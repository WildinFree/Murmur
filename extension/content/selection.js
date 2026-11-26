// Phase 5 safe text selection detector (supports accessible Shadow DOM, excludes editable/sensitive fields,
// preserves native selection, and computes viewport-aware toolbar coordinates).

(() => {
  if (globalThis.MurmurSelection) return;

  const EDITABLE_ROLES = new Set(["textbox", "searchbox", "combobox", "spinbutton"]);
  const SENSITIVE_INPUT_TYPES = new Set(["password", "hidden", "email", "tel", "search", "text", "url", "number"]);

  function walkAncestorsAcrossShadow(node, visitFn) {
    let cur = node?.nodeType === Node.TEXT_NODE ? node.parentElement : node;
    while (cur) {
      if (visitFn(cur)) return true;
      if (cur.parentElement) {
        cur = cur.parentElement;
      } else {
        const root = cur.getRootNode?.();
        cur = root instanceof ShadowRoot ? root.host : null;
      }
    }
    return false;
  }

  function isEditableOrSensitive(node) {
    if (!node) return false;
    return walkAncestorsAcrossShadow(node, (el) => {
      if (el.nodeType !== Node.ELEMENT_NODE) return false;
      const tag = el.tagName;
      if (tag === "TEXTAREA" || tag === "SELECT") return true;
      if (tag === "INPUT") {
        const t = (el.getAttribute("type") || "text").toLowerCase();
        return SENSITIVE_INPUT_TYPES.has(t) || !el.readOnly || t === "password";
      }
      if (el.isContentEditable) return true;
      const ce = el.getAttribute?.("contenteditable");
      if (ce === "" || ce === "true" || ce === "plaintext-only") return true;
      const role = (el.getAttribute?.("role") || "").toLowerCase().trim();
      if (EDITABLE_ROLES.has(role)) return true;
      return false;
    });
  }

  function isInsideOwnUi(node) {
    if (!node) return false;
    return walkAncestorsAcrossShadow(node, (el) => globalThis.MurmurExtractor?.isOwnUiElement(el));
  }

  function collectOpenShadowRoots(root = document.body || document.documentElement) {
    const roots = [];
    if (!root) return roots;
    const queue = [root];
    let visited = 0;
    const MAX_SCAN = 2500;
    while (queue.length > 0 && visited < MAX_SCAN) {
      const el = queue.shift();
      visited += 1;
      if (el.nodeType !== Node.ELEMENT_NODE) continue;
      if (globalThis.MurmurExtractor?.isOwnUiElement(el)) continue;
      if (el.shadowRoot) {
        roots.push(el.shadowRoot);
        queue.push(...el.shadowRoot.children);
      }
      if (el.children?.length) {
        for (let i = 0; i < el.children.length; i++) {
          queue.push(el.children[i]);
        }
      }
    }
    return roots;
  }

  // Locate active Selection across light DOM or accessible open ShadowRoot instances.
  function findActiveSelection(doc = document) {
    const openRoots = collectOpenShadowRoots(doc.body || doc.documentElement);

    for (const sr of openRoots) {
      if (typeof sr.getSelection === "function") {
        try {
          const s = sr.getSelection();
          if (s && s.rangeCount > 0 && !s.isCollapsed && s.toString().trim()) {
            return { sel: s, isShadow: true };
          }
        } catch {}
      }
    }

    const docSel = window.getSelection();
    if (!docSel) return null;

    if (doc.activeElement && isEditableOrSensitive(doc.activeElement) && docSel.isCollapsed) {
      return null;
    }

    if (typeof docSel.getComposedRanges === "function" && openRoots.length > 0) {
      try {
        const composed = docSel.getComposedRanges({ shadowRoots: openRoots });
        if (composed.length > 0 && !composed[0].collapsed) {
          const cr = composed[0];
          const sRoot = cr.startContainer?.getRootNode?.();
          const eRoot = cr.endContainer?.getRootNode?.();
          const inOpenShadow = (sRoot instanceof ShadowRoot && openRoots.includes(sRoot)) ||
            (eRoot instanceof ShadowRoot && openRoots.includes(eRoot));
          if (inOpenShadow) {
            return { sel: docSel, composedRanges: composed, isShadow: true };
          }
        }
      } catch {}
    }

    if (!docSel.isCollapsed && docSel.rangeCount > 0) {
      return { sel: docSel, isShadow: false };
    }
    return null;
  }

  function getSelectionBounds(range) {
    if (!range) return null;
    const rects = Array.from(range.getClientRects ? range.getClientRects() : []).filter(
      (r) => r.width > 0.5 && r.height > 0.5
    );
    if (rects.length > 0) {
      const first = rects[0];
      const last = rects[rects.length - 1];
      let minLeft = first.left;
      let maxRight = first.right;
      for (const r of rects) {
        if (r.left < minLeft) minLeft = r.left;
        if (r.right > maxRight) maxRight = r.right;
      }
      return {
        firstRect: first,
        lastRect: last,
        union: { left: minLeft, top: first.top, right: maxRight, bottom: last.bottom },
      };
    }
    const r = range.getBoundingClientRect();
    if (!r || (r.width === 0 && r.height === 0)) return null;
    return {
      firstRect: r,
      lastRect: r,
      union: { left: r.left, top: r.top, right: r.right, bottom: r.bottom },
    };
  }

  function detectReadableSelection() {
    const found = findActiveSelection();
    if (!found) return null;

    const { sel, composedRanges, isShadow } = found;
    let range = !isShadow && sel.rangeCount > 0 ? sel.getRangeAt(0) : null;
    if (!range && composedRanges?.length) {
      try {
        const cr = composedRanges[0];
        if (isInsideOwnUi(cr.startContainer) || isInsideOwnUi(cr.endContainer)) return null;
        if (isEditableOrSensitive(cr.startContainer) || isEditableOrSensitive(cr.endContainer)) return null;
        if (cr.startContainer.getRootNode() === cr.endContainer.getRootNode()) {
          range = (cr.startContainer.ownerDocument || document).createRange();
          range.setStart(cr.startContainer, cr.startOffset);
          range.setEnd(cr.endContainer, cr.endOffset);
        }
      } catch {}
    } else if (sel.rangeCount > 0 && !range) {
      range = sel.getRangeAt(0);
    }

    if (!range) return null;
    if (isInsideOwnUi(range.startContainer) || isInsideOwnUi(range.endContainer)) return null;
    if (isEditableOrSensitive(range.startContainer) || isEditableOrSensitive(range.endContainer)) return null;

    const extracted = globalThis.MurmurExtractor.extractFromSelection({
      rangeCount: 1,
      isCollapsed: false,
      getRangeAt: () => range,
      toString: () => range.toString() || sel.toString(),
    });

    const text = (extracted.rawText || "").trim();
    if (!text) return null;

    const bounds = getSelectionBounds(range);
    if (!bounds) return null;

    return {
      text,
      segments: extracted.segments,
      bounds,
    };
  }

  // Choose coordinates avoiding covering selected lines and clamping strictly inside viewport.
  function computeToolbarCoords(bounds, barWidth = 200, barHeight = 36) {
    const margin = 8;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const { firstRect, lastRect, union } = bounds;

    let top = firstRect.top - barHeight - margin;
    if (top < margin) {
      top = lastRect.bottom + margin;
    }
    if (top + barHeight > vh - margin) {
      // Very tall multi-screen selection filling viewport: pin cleanly near bottom-right without hiding first line.
      top = Math.max(margin, vh - barHeight - margin);
    }

    const left = Math.min(
      Math.max(margin, union.left),
      Math.max(margin, vw - barWidth - margin)
    );
    return { left: Math.round(left), top: Math.round(top) };
  }

  globalThis.MurmurSelection = {
    isEditableOrSensitive,
    detectReadableSelection,
    computeToolbarCoords,
  };
})();
