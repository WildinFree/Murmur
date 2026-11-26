// Phase 5 DOM text extractor: filters boilerplate/hidden nodes, honors block breaks,
// traverses open Shadow DOM & same-origin iframes, and preserves exact Text-node offsets.

(() => {
  if (globalThis.MurmurExtractor) return;

  const ALWAYS_SKIP_TAGS = new Set([
    "SCRIPT",
    "STYLE",
    "NOSCRIPT",
    "TEMPLATE",
    "SVG",
    "MATH",
    "CANVAS",
    "VIDEO",
    "AUDIO",
    "OBJECT",
    "EMBED",
    "INPUT",
    "TEXTAREA",
    "SELECT",
    "OPTION",
    "DATALIST",
  ]);

  const REGION_SKIP_TAGS = new Set([
    "NAV",
    "ASIDE",
    "BUTTON",
    "FORM",
    "DIALOG",
    "MENU",
  ]);

  const REGION_SKIP_ROLES = new Set([
    "navigation",
    "complementary",
    "banner",
    "contentinfo",
    "menu",
    "menubar",
    "toolbar",
    "dialog",
    "alertdialog",
    "search",
  ]);

  const BLOCK_TAGS = new Set([
    "ADDRESS", "ARTICLE", "ASIDE", "BLOCKQUOTE", "DD", "DETAILS", "DIALOG", "DIV",
    "DL", "DT", "FIELDSET", "FIGCAPTION", "FIGURE", "FOOTER", "FORM",
    "H1", "H2", "H3", "H4", "H5", "H6", "HEADER", "HGROUP", "HR", "LI",
    "MAIN", "NAV", "OL", "P", "PRE", "SECTION", "SUMMARY", "TABLE", "TD",
    "TH", "THEAD", "TBODY", "TFOOT", "TR", "UL",
  ]);

  // Conservative word-boundary pattern so words like "header", "read", "thread", "shadow" are never matched.
  const AD_TOKEN_RE = /(?:^|[\s_-])(advert|advertisement|sponsored|ad-slot|ad-banner|adsbygoogle)(?:$|[\s_-])/i;

  function isOwnUiElement(el) {
    return Boolean(
      el &&
      el.nodeType === Node.ELEMENT_NODE &&
      (el.id === "murmur-poc-host" ||
        el.id === "murmur-region-host" ||
        el.hasAttribute?.("data-murmur-ui"))
    );
  }

  function isHiddenElement(el) {
    if (!el || el.nodeType !== Node.ELEMENT_NODE) return false;
    if (el.hidden || el.getAttribute("aria-hidden") === "true") return true;
    const win = el.ownerDocument?.defaultView || window;
    let style;
    try {
      style = win.getComputedStyle(el);
    } catch {
      return false;
    }
    if (!style) return false;
    if (style.display === "none" || style.visibility === "hidden" || style.visibility === "collapse") {
      return true;
    }
    // Check collapsed elements that aren't display:contents (e.g. sr-only / 0px boxes)
    if (style.display !== "contents") {
      const w = parseFloat(style.width);
      const h = parseFloat(style.height);
      if ((w === 0 && h === 0) && el.getClientRects().length === 0) {
        return true;
      }
    }
    return false;
  }

  function isExcludedElement(el, mode, rootEl) {
    if (!el || el.nodeType !== Node.ELEMENT_NODE) return false;
    if (isOwnUiElement(el)) return true;
    if (ALWAYS_SKIP_TAGS.has(el.tagName)) return true;
    if (isHiddenElement(el)) return true;

    if (mode === "region") {
      if (REGION_SKIP_TAGS.has(el.tagName) && el !== rootEl) return true;
      if (el.tagName === "FOOTER" && el !== rootEl) return true;
      const role = (el.getAttribute("role") || "").toLowerCase().trim();
      if (role && REGION_SKIP_ROLES.has(role) && el !== rootEl) return true;
      if (el.getAttribute("aria-modal") === "true") return true;
      if (el !== rootEl && (el.hasAttribute("data-ad-slot") || el.classList?.contains("adsbygoogle"))) {
        return true;
      }
      if (el !== rootEl) {
        const marker = `${el.id || ""} ${typeof el.className === "string" ? el.className : ""}`;
        if (marker.trim() && AD_TOKEN_RE.test(marker)) return true;
      }
    }
    return false;
  }

  function isBlockElement(el) {
    if (!el || el.nodeType !== Node.ELEMENT_NODE) return false;
    if (BLOCK_TAGS.has(el.tagName)) return true;
    const win = el.ownerDocument?.defaultView || window;
    try {
      const d = win.getComputedStyle(el).display;
      return (
        d === "block" ||
        d === "flex" ||
        d === "grid" ||
        d === "list-item" ||
        d === "table" ||
        d === "table-row" ||
        d === "table-cell" ||
        d === "flow-root"
      );
    } catch {
      return false;
    }
  }

  function createBufferBuilder() {
    let out = "";
    const segments = [];
    let pendingSpace = false;
    let pendingNewlines = 0;

    function requestLineBreak(count = 2) {
      if (!out) return;
      pendingNewlines = Math.max(pendingNewlines, count);
      pendingSpace = false;
    }

    function appendFlushedBreak() {
      if (!out) {
        pendingNewlines = 0;
        pendingSpace = false;
        return;
      }
      if (pendingNewlines > 0) {
        out += pendingNewlines >= 2 ? "\n\n" : "\n";
        pendingNewlines = 0;
        pendingSpace = false;
      } else if (pendingSpace) {
        out += " ";
        pendingSpace = false;
      }
    }

    function appendTextSlice(textNode, sliceStart, sliceEnd) {
      const raw = textNode.data;
      const start = Math.max(0, sliceStart);
      const end = Math.min(raw.length, sliceEnd);
      if (start >= end) return;

      let pos = start;
      while (pos < end) {
        // Consume whitespace run
        if (/\s/.test(raw[pos])) {
          while (pos < end && /\s/.test(raw[pos])) {
            pos += 1;
          }
          if (out && pendingNewlines === 0) {
            pendingSpace = true;
          }
          continue;
        }
        // Consume contiguous non-whitespace token and preserve exact 1:1 DOM offset mapping
        const tokStart = pos;
        while (pos < end && !/\s/.test(raw[pos])) {
          pos += 1;
        }
        appendFlushedBreak();
        const token = raw.slice(tokStart, pos);
        const textStart = out.length;
        out += token;
        segments.push({
          node: textNode,
          domStart: tokStart,
          domEnd: pos,
          textStart,
          textEnd: out.length,
        });
      }
    }

    return {
      requestLineBreak,
      appendTextSlice,
      build() {
        return {
          rawText: out.trimEnd(),
          segments,
        };
      },
    };
  }

  function walkNodeTree(node, mode, rootEl, builder, rangeFilterFn = null) {
    if (!node) return;
    if (node.nodeType === Node.TEXT_NODE) {
      const slice = rangeFilterFn ? rangeFilterFn(node) : { start: 0, end: node.length };
      if (slice && slice.start < slice.end) {
        builder.appendTextSlice(node, slice.start, slice.end);
      }
      return;
    }

    if (node.nodeType !== Node.ELEMENT_NODE && node.nodeType !== Node.DOCUMENT_FRAGMENT_NODE) {
      return;
    }

    if (node.nodeType === Node.ELEMENT_NODE) {
      if (isExcludedElement(node, mode, rootEl)) return;
      if (node.tagName === "BR") {
        builder.requestLineBreak(1);
        return;
      }
      if (node.tagName === "IFRAME") {
        try {
          const idoc = node.contentDocument;
          if (idoc?.body) {
            builder.requestLineBreak(2);
            walkNodeTree(idoc.body, mode, idoc.body, builder, rangeFilterFn);
            builder.requestLineBreak(2);
          }
        } catch {
          // Cross-origin iframe safely skipped.
        }
        return;
      }
    }

    const isBlk = node.nodeType === Node.ELEMENT_NODE && node !== rootEl && isBlockElement(node);
    if (isBlk) builder.requestLineBreak(2);

    // Traverse accessible open Shadow DOM first, fallback/paired with light DOM slot content.
    if (node.nodeType === Node.ELEMENT_NODE && node.shadowRoot) {
      for (const child of node.shadowRoot.childNodes) {
        walkNodeTree(child, mode, rootEl, builder, rangeFilterFn);
      }
    }
    if (node.tagName === "SLOT" && typeof node.assignedNodes === "function") {
      const assigned = node.assignedNodes({ flatten: true });
      for (const aNode of assigned) {
        walkNodeTree(aNode, mode, rootEl, builder, rangeFilterFn);
      }
      return;
    }

    for (const child of node.childNodes) {
      walkNodeTree(child, mode, rootEl, builder, rangeFilterFn);
    }

    if (isBlk) builder.requestLineBreak(2);
  }

  function extractFromRegion(rootEl) {
    if (!rootEl) return { rawText: "", segments: [], wordCount: 0 };
    const builder = createBufferBuilder();
    walkNodeTree(rootEl, "region", rootEl, builder, null);
    const { rawText, segments } = builder.build();
    const words = rawText.trim() ? rawText.trim().split(/\s+/).length : 0;
    return { rawText, segments, wordCount: words };
  }

  function makeRangeFilter(range) {
    return (textNode) => {
      let start = 0;
      let end = textNode.length;
      if (textNode === range.startContainer) start = Math.max(start, range.startOffset);
      if (textNode === range.endContainer) end = Math.min(end, range.endOffset);
      try {
        if (!range.intersectsNode(textNode)) return null;
      } catch {
        // Cross-root nodes checked via start/end container fallback
        if (textNode !== range.startContainer && textNode !== range.endContainer) return null;
      }
      return start < end ? { start, end } : null;
    };
  }

  function extractFromSelection(sel) {
    if (!sel || sel.rangeCount === 0 || sel.isCollapsed) {
      return { rawText: "", segments: [], fallbackText: "" };
    }
    const builder = createBufferBuilder();
    for (let i = 0; i < sel.rangeCount; i++) {
      const range = sel.getRangeAt(i);
      const ancestor = range.commonAncestorContainer;
      const walkRoot =
        ancestor.nodeType === Node.TEXT_NODE ? ancestor.parentElement || ancestor : ancestor;
      walkNodeTree(walkRoot, "selection", walkRoot, builder, makeRangeFilter(range));
      if (i + 1 < sel.rangeCount) builder.requestLineBreak(2);
    }
    const built = builder.build();
    const fallbackText = sel.toString().trim();
    if (!built.rawText && fallbackText) {
      return { rawText: fallbackText, segments: built.segments, fallbackText };
    }
    return { ...built, fallbackText };
  }

  // Binary search rawText [origStart, origEnd) back into live DOM boundary points for Phase 6 Range construction.
  function resolveDomRange(segments, origStart, origEnd) {
    if (!segments || segments.length === 0 || origEnd <= origStart) return null;

    let lo = 0;
    let hi = segments.length - 1;
    let startSegIdx = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const seg = segments[mid];
      if (seg.textEnd <= origStart) {
        lo = mid + 1;
      } else {
        startSegIdx = mid;
        hi = mid - 1;
      }
    }
    if (startSegIdx === -1) return null;

    let endSegIdx = startSegIdx;
    lo = startSegIdx;
    hi = segments.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const seg = segments[mid];
      if (seg.textStart < origEnd) {
        endSegIdx = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }

    const sSeg = segments[startSegIdx];
    const eSeg = segments[endSegIdx];
    const startOffset = sSeg.domStart + Math.max(0, origStart - sSeg.textStart);
    const endOffset = eSeg.domStart + Math.min(eSeg.domEnd - eSeg.domStart, origEnd - eSeg.textStart);
    if (!sSeg.node.isConnected || !eSeg.node.isConnected) return null;

    try {
      const doc = sSeg.node.ownerDocument || document;
      const range = doc.createRange();
      range.setStart(sSeg.node, Math.min(startOffset, sSeg.node.length));
      range.setEnd(eSeg.node, Math.min(endOffset, eSeg.node.length));
      return range;
    } catch {
      return null;
    }
  }

  globalThis.MurmurExtractor = {
    isOwnUiElement,
    isHiddenElement,
    isExcludedElement,
    extractFromRegion,
    extractFromSelection,
    resolveDomRange,
  };
})();
