"""Lightweight pure-stdlib Chrome Native Messaging parent router with idle child-worker exit."""

from __future__ import annotations

from collections import deque
import os
from pathlib import Path
import subprocess
import sys
import threading
import time

# IMPORTANT: Keep this module stdlib-only (+ voices/protocol) so idle router RSS stays ~16 MB.
from .protocol import read_frame, write_frame
from .voices import VoiceRegistry

DEFAULT_IDLE_TIMEOUT_SEC = 240.0  # 4 minutes (within approved 3-5 min range)


def _get_process_rss_mb(pid: int) -> float | None:
    """Query process working set via Win32 API or /proc without importing psutil in router."""
    if os.name == "nt":
        try:
            import ctypes
            from ctypes import wintypes

            class PROCESS_MEMORY_COUNTERS(ctypes.Structure):
                _fields_ = [
                    ("cb", wintypes.DWORD),
                    ("PageFaultCount", wintypes.DWORD),
                    ("PeakWorkingSetSize", ctypes.c_size_t),
                    ("WorkingSetSize", ctypes.c_size_t),
                    ("QuotaPeakPagedPoolUsage", ctypes.c_size_t),
                    ("QuotaPagedPoolUsage", ctypes.c_size_t),
                    ("QuotaPeakNonPagedPoolUsage", ctypes.c_size_t),
                    ("QuotaNonPagedPoolUsage", ctypes.c_size_t),
                    ("PagefileUsage", ctypes.c_size_t),
                    ("PeakPagefileUsage", ctypes.c_size_t),
                ]

            k32 = ctypes.windll.kernel32
            psapi = ctypes.windll.psapi
            h = k32.OpenProcess(0x0400 | 0x0010, False, pid)
            if not h:
                return None
            try:
                pmc = PROCESS_MEMORY_COUNTERS()
                pmc.cb = ctypes.sizeof(pmc)
                if psapi.GetProcessMemoryInfo(h, ctypes.byref(pmc), pmc.cb):
                    return round(pmc.WorkingSetSize / 1048576.0, 1)
            finally:
                k32.CloseHandle(h)
        except Exception:
            return None
    return None


def _attach_win32_kill_job(proc: subprocess.Popen[bytes]) -> int | None:
    """Bind worker process tree (including uv venv shim grandchildren) to a KillOnJobClose Job."""
    if os.name != "nt":
        return None
    try:
        import ctypes
        from ctypes import wintypes

        class JOBOBJECT_BASIC_LIMIT_INFORMATION(ctypes.Structure):
            _fields_ = [
                ("PerProcessUserTimeLimit", ctypes.c_int64),
                ("PerJobUserTimeLimit", ctypes.c_int64),
                ("LimitFlags", wintypes.DWORD),
                ("MinimumWorkingSetSize", ctypes.c_size_t),
                ("MaximumWorkingSetSize", ctypes.c_size_t),
                ("ActiveProcessLimit", wintypes.DWORD),
                ("Affinity", ctypes.c_size_t),
                ("PriorityClass", wintypes.DWORD),
                ("SchedulingClass", wintypes.DWORD),
            ]

        class IO_COUNTERS(ctypes.Structure):
            _fields_ = [(name, ctypes.c_uint64) for name in (
                "ReadOperationCount", "WriteOperationCount", "OtherOperationCount",
                "ReadTransferCount", "WriteTransferCount", "OtherTransferCount",
            )]

        class JOBOBJECT_EXTENDED_LIMIT_INFORMATION(ctypes.Structure):
            _fields_ = [
                ("BasicLimitInformation", JOBOBJECT_BASIC_LIMIT_INFORMATION),
                ("IoInfo", IO_COUNTERS),
                ("ProcessMemoryLimit", ctypes.c_size_t),
                ("JobMemoryLimit", ctypes.c_size_t),
                ("PeakProcessMemoryUsed", ctypes.c_size_t),
                ("PeakJobMemoryUsed", ctypes.c_size_t),
            ]

        k32 = ctypes.windll.kernel32
        k32.CreateJobObjectW.restype = wintypes.HANDLE
        job = k32.CreateJobObjectW(None, None)
        if not job:
            return None
        info = JOBOBJECT_EXTENDED_LIMIT_INFORMATION()
        info.BasicLimitInformation.LimitFlags = 0x2000  # JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
        ok_info = k32.SetInformationJobObject(job, 9, ctypes.byref(info), ctypes.sizeof(info))
        ok_assign = k32.AssignProcessToJobObject(job, int(proc._handle)) if ok_info else False
        if not ok_assign:
            k32.CloseHandle(job)
            return None
        return int(job)
    except Exception:
        return None


def _close_win32_job(job_handle: int | None) -> None:
    if os.name == "nt" and job_handle:
        try:
            import ctypes

            ctypes.windll.kernel32.TerminateJobObject(job_handle, 0)
            ctypes.windll.kernel32.CloseHandle(job_handle)
        except Exception:
            pass


class NativeMessagingRouter:
    """Routes Chrome Native Messaging frames to an isolated, lazily spawned Kokoro worker."""

    def __init__(
        self,
        model_dir: Path,
        idle_timeout_sec: float = DEFAULT_IDLE_TIMEOUT_SEC,
        python_exe: str | None = None,
    ) -> None:
        self.model_dir = Path(model_dir).resolve()
        self.engine_root = Path(__file__).resolve().parents[1]
        self.registry = VoiceRegistry(self.model_dir)
        self.idle_timeout_sec = float(idle_timeout_sec)
        self.python_exe = python_exe or sys.executable

        self._chrome_write_lock = threading.Lock()
        self._worker_lock = threading.Lock()
        self._state_lock = threading.Lock()
        self._worker: subprocess.Popen[bytes] | None = None
        self._worker_job_handle: int | None = None
        self._worker_reader: threading.Thread | None = None
        self._worker_stderr_reader: threading.Thread | None = None
        self._worker_stderr_tail: deque[str] = deque(maxlen=25)
        self._worker_ready_event = threading.Event()
        self._worker_starting = False
        self._pending_worker_msg: dict | None = None

        self._active_gen_id = 0
        self._session_active = False
        self._last_activity = time.monotonic()
        self._stop_watchdog = threading.Event()
        self._watchdog_thread: threading.Thread | None = None

    def emit_chrome(self, obj: dict) -> None:
        write_frame(sys.stdout.buffer, obj, lock=self._chrome_write_lock, enforce_host_cap=True)

    def _touch(self, session_active: bool | None = None) -> None:
        with self._state_lock:
            self._last_activity = time.monotonic()
            if session_active is not None:
                self._session_active = session_active

    def _spawn_worker_locked(self) -> subprocess.Popen[bytes]:
        """Spawn isolated Kokoro child worker without blocking stdin while imports run (caller holds _worker_lock)."""
        self._worker_ready_event.clear()
        self._worker_stderr_tail.clear()
        self._worker_starting = True
        env = os.environ.copy()
        env["HF_HUB_OFFLINE"] = "1"
        env["PYTHONUNBUFFERED"] = "1"
        env["PYTHONPATH"] = str(self.engine_root)

        creationflags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
        proc = subprocess.Popen(
            [self.python_exe, "-u", "-m", "murmur_engine.worker"],
            cwd=str(self.engine_root),
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            env=env,
            creationflags=creationflags,
        )
        self._worker = proc
        self._worker_job_handle = _attach_win32_kill_job(proc)
        self._worker_reader = threading.Thread(
            target=self._pump_worker_stdout,
            args=(proc,),
            name="murmur-worker-pump",
            daemon=True,
        )
        self._worker_stderr_reader = threading.Thread(
            target=self._pump_worker_stderr,
            args=(proc,),
            name="murmur-worker-stderr",
            daemon=True,
        )
        self._worker_reader.start()
        self._worker_stderr_reader.start()
        return proc

    def _pump_worker_stderr(self, proc: subprocess.Popen[bytes]) -> None:
        if proc.stderr is None:
            return
        try:
            for raw_line in proc.stderr:
                line = raw_line.decode("utf-8", errors="replace").rstrip()
                if line:
                    self._worker_stderr_tail.append(line)
        except Exception:
            pass

    def _dispatch_worker_request(self, msg: dict) -> None:
        """Forward synthesize/preview immediately if worker is ready, else enqueue across non-blocking boot."""
        gid = int(msg["genId"])
        write_now: subprocess.Popen[bytes] | None = None
        emit_starting = False
        with self._worker_lock:
            alive = self._worker is not None and self._worker.poll() is None
            if alive and self._worker_ready_event.is_set():
                write_now = self._worker
                self._pending_worker_msg = None
            else:
                self._pending_worker_msg = msg
                emit_starting = True
                if not alive or not self._worker_starting:
                    self._spawn_worker_locked()
            if write_now is not None and write_now.stdin is not None:
                write_frame(write_now.stdin, msg, enforce_host_cap=False)
                return

        if emit_starting:
            self.emit_chrome(
                {
                    "type": "status",
                    "status": "loading",
                    "phase": "starting_engine",
                    "genId": gid,
                }
            )

    def _pump_worker_stdout(self, proc: subprocess.Popen[bytes]) -> None:
        assert proc.stdout is not None
        try:
            while True:
                msg = read_frame(proc.stdout)
                if msg is None:
                    break
                mtype = msg.get("type")
                if mtype == "worker_ready":
                    pending: dict | None = None
                    with self._worker_lock:
                        if self._worker is proc:
                            self._worker_ready_event.set()
                            self._worker_starting = False
                            pending = self._pending_worker_msg
                            self._pending_worker_msg = None
                            if pending is not None and proc.stdin is not None:
                                with self._state_lock:
                                    cur_gid = self._active_gen_id
                                if int(pending["genId"]) == cur_gid:
                                    write_frame(proc.stdin, pending, enforce_host_cap=False)
                    continue
                msg_gid = msg.get("genId")
                with self._state_lock:
                    active_gid = self._active_gen_id
                if mtype in ("audio_chunk", "stream_done", "segmented", "status", "model_loaded", "cancelled", "error"):
                    if msg_gid is not None and int(msg_gid) != active_gid:
                        continue
                if mtype in ("stream_done", "error", "cancelled"):
                    self._touch(session_active=False)
                elif mtype == "audio_chunk":
                    self._touch()
                self.emit_chrome(msg)
        except Exception:
            pass
        finally:
            try:
                rc = proc.wait(timeout=1.5)
            except subprocess.TimeoutExpired:
                rc = proc.poll()
            stderr_tail = "\n".join(self._worker_stderr_tail)[-1200:]
            with self._worker_lock:
                was_current = self._worker is proc
                if was_current:
                    self._worker = None
                    self._worker_starting = False
                    self._pending_worker_msg = None
                    self._worker_ready_event.clear()
                    with self._state_lock:
                        self._session_active = False
            if was_current and rc != 0 and not self._stop_watchdog.is_set():
                self.emit_chrome(
                    {
                        "type": "worker_crashed",
                        "returncode": rc if rc is not None else -1,
                        "detail": stderr_tail or None,
                    }
                )

    def unload_worker(self, reason: str = "manual") -> dict:
        with self._worker_lock:
            proc = self._worker
            job_handle = self._worker_job_handle
            self._worker = None
            self._worker_job_handle = None
            self._worker_starting = False
            self._pending_worker_msg = None
            self._worker_ready_event.clear()
            with self._state_lock:
                self._session_active = False
        if proc is not None and proc.poll() is None:
            try:
                assert proc.stdin is not None
                write_frame(proc.stdin, {"type": "shutdown"}, enforce_host_cap=False)
                proc.stdin.close()
            except Exception:
                pass
            try:
                proc.wait(timeout=3.0)
            except subprocess.TimeoutExpired:
                proc.terminate()
                proc.wait(timeout=2.0)
        _close_win32_job(job_handle)
        rss = _get_process_rss_mb(os.getpid())
        payload = {"type": "unloaded", "reason": reason, "routerRssMb": rss}
        return payload

    def _send_if_alive(self, obj: dict) -> bool:
        with self._worker_lock:
            proc = self._worker if self._worker and self._worker.poll() is None else None
            if proc is None or proc.stdin is None or not self._worker_ready_event.is_set():
                return False
            write_frame(proc.stdin, obj, enforce_host_cap=False)
            return True

    def _watchdog_loop(self) -> None:
        interval = max(0.05, min(5.0, self.idle_timeout_sec / 2.0))
        while not self._stop_watchdog.wait(interval):
            with self._worker_lock:
                alive = self._worker is not None and self._worker.poll() is None
            with self._state_lock:
                idle_for = time.monotonic() - self._last_activity
                should_unload = alive and not self._session_active and idle_for >= self.idle_timeout_sec
            if should_unload:
                info = self.unload_worker(reason="idle_timeout")
                self.emit_chrome(info)

    def handle_message(self, msg: dict) -> bool:
        """Process one incoming message from Chrome. Returns False to quit router."""
        mtype = msg.get("type")
        if mtype == "ping":
            with self._worker_lock:
                worker_alive = self._worker is not None and self._worker.poll() is None
            self.emit_chrome(
                {
                    "type": "pong",
                    "pid": os.getpid(),
                    "workerAlive": worker_alive,
                    "routerRssMb": _get_process_rss_mb(os.getpid()),
                }
            )
            return True

        if mtype == "get_voices":
            self.registry.refresh()
            self.emit_chrome({"type": "voices", "voices": self.registry.to_dict_list()})
            return True

        if mtype == "status":
            if not self._send_if_alive({"type": "status"}):
                self.emit_chrome(
                    {
                        "type": "worker_status",
                        "workerAlive": False,
                        "modelLoaded": False,
                        "routerRssMb": _get_process_rss_mb(os.getpid()),
                        "idleTimeoutSec": self.idle_timeout_sec,
                    }
                )
            return True

        if mtype in ("synthesize", "preview"):
            gid = int(msg["genId"])
            with self._state_lock:
                self._active_gen_id = gid
                self._last_activity = time.monotonic()
                self._session_active = True
            self._dispatch_worker_request(msg)
            return True

        if mtype == "cancel":
            with self._worker_lock:
                with self._state_lock:
                    self._active_gen_id = int(msg.get("genId") or (self._active_gen_id + 1))
                    gid = self._active_gen_id
                    self._last_activity = time.monotonic()
                    self._session_active = False
                self._pending_worker_msg = None
                proc = self._worker if self._worker and self._worker.poll() is None else None
                if proc is not None and proc.stdin is not None and self._worker_ready_event.is_set():
                    write_frame(proc.stdin, {"type": "cancel", "genId": gid}, enforce_host_cap=False)
                else:
                    self.emit_chrome({"type": "cancelled", "genId": gid})
            return True

        if mtype in ("pause", "resume", "chunk_ack"):
            if mtype == "pause":
                self._touch(session_active=False)
            elif mtype == "resume":
                self._touch(session_active=True)
            else:
                self._touch()
            self._send_if_alive(msg)
            return True

        if mtype == "unload":
            with self._state_lock:
                self._active_gen_id += 1
            info = self.unload_worker(reason="manual")
            self.emit_chrome(info)
            return True

        if mtype == "quit":
            return False

        self.emit_chrome({"type": "error", "error": f"Unknown command: {mtype}"})
        return True

    def run(self) -> int:
        self._watchdog_thread = threading.Thread(
            target=self._watchdog_loop, name="murmur-idle-watchdog", daemon=True
        )
        self._watchdog_thread.start()
        self.emit_chrome(
            {
                "type": "host_ready",
                "pid": os.getpid(),
                "routerRssMb": _get_process_rss_mb(os.getpid()),
                "voices": self.registry.to_dict_list(),
            }
        )
        try:
            while True:
                msg = read_frame(sys.stdin.buffer)
                if msg is None:
                    break
                if not self.handle_message(msg):
                    break
        finally:
            self._stop_watchdog.set()
            self.unload_worker(reason="host_exit")
        return 0


if __name__ == "__main__":
    engine_root = Path(__file__).resolve().parents[1]
    idle_sec = float(os.environ.get("MURMUR_IDLE_TIMEOUT_SEC", DEFAULT_IDLE_TIMEOUT_SEC))
    raise SystemExit(NativeMessagingRouter(engine_root.parent / "model", idle_timeout_sec=idle_sec).run())
