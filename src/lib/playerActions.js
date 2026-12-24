export function marquee(
  node,
  { lowPowerMode = false, pageVisible = true, baseSpeed = 30, pauseDuration = 2000 } = {},
) {
  const span = node.querySelector("span");
  if (!span) return;

  const originalDisplay = span.style.display;
  const originalWhiteSpace = span.style.whiteSpace;

  const slide = node.closest(".fade-slide");
  const isActive = () => {
    if (!slide) return true;
    return pageVisible && slide.classList.contains("visible");
  };

  let animation = null;
  let resizeObserver = null;
  let slideObserver = null;
  let textObserver = null;

  function stopAnimation(reset = true) {
    if (animation) {
      animation.cancel();
      animation = null;
    }
    if (reset) span.style.transform = "";
  }

  function restoreSpanStyles() {
    span.style.display = originalDisplay;
    span.style.whiteSpace = originalWhiteSpace;
  }

  function refreshAnimation() {
    stopAnimation();

    if (lowPowerMode) {
      restoreSpanStyles();
      return;
    }

    span.style.display = "inline-block";
    span.style.whiteSpace = "nowrap";

    if (!isActive()) return;

    const distance = Math.max(0, span.scrollWidth - node.clientWidth);
    if (distance <= 0) return;

    const travelTime = Math.max((distance / baseSpeed) * 1000, 1);
    const totalDuration = travelTime + pauseDuration * 2;
    const pauseRatio = pauseDuration / totalDuration;

    animation = span.animate(
      [
        { transform: "translateX(0px)", offset: 0 },
        { transform: "translateX(0px)", offset: pauseRatio },
        {
          transform: `translateX(${-distance}px)`,
          offset: 1 - pauseRatio,
        },
        { transform: `translateX(${-distance}px)`, offset: 1 },
      ],
      {
        duration: totalDuration,
        iterations: Infinity,
        direction: "alternate",
        easing: "linear",
        fill: "both",
      },
    );
  }

  function disconnectObservers() {
    resizeObserver?.disconnect();
    resizeObserver = null;
    slideObserver?.disconnect();
    slideObserver = null;
    textObserver?.disconnect();
    textObserver = null;
  }

  function connectObservers() {
    if (resizeObserver) return;

    resizeObserver = new ResizeObserver(refreshAnimation);
    resizeObserver.observe(node);

    if (slide) {
      slideObserver = new MutationObserver(() => {
        if (isActive()) {
          refreshAnimation();
        } else {
          stopAnimation();
        }
      });
      slideObserver.observe(slide, {
        attributes: true,
        attributeFilter: ["class"],
      });
    }

    textObserver = new MutationObserver(refreshAnimation);
    textObserver.observe(span, {
      childList: true,
      characterData: true,
      subtree: true,
    });
  }

  if (lowPowerMode) {
    restoreSpanStyles();
  } else {
    connectObservers();
    refreshAnimation();
  }

  return {
    update(nextParams = {}) {
      lowPowerMode =
        nextParams.lowPowerMode === undefined
          ? lowPowerMode
          : !!nextParams.lowPowerMode;
      pageVisible = nextParams.pageVisible ?? pageVisible;
      baseSpeed = nextParams.baseSpeed ?? baseSpeed;
      pauseDuration = nextParams.pauseDuration ?? pauseDuration;

      if (lowPowerMode) {
        stopAnimation();
        disconnectObservers();
        restoreSpanStyles();
        return;
      }

      connectObservers();
      refreshAnimation();
    },
    destroy() {
      stopAnimation();
      disconnectObservers();
      restoreSpanStyles();
    },
  };
}

export function smoothImage(node, params) {
  let { src, fallbackSrc, isBg = false, lowPowerMode = false } = params || {};
  let lastSrc = Symbol("uninitialized");
  let pending = null;
  let directImageError = null;

  const parent = node.parentElement;

  function clearDirectImageError() {
    if (!directImageError) return;
    node.removeEventListener("error", directImageError);
    directImageError = null;
  }

  function setFallbackDirect() {
    if (!fallbackSrc) return;
    if (isBg) {
      node.style.backgroundImage = `url("${fallbackSrc}")`;
    } else {
      node.src = fallbackSrc;
    }
  }

  function fadeOutOldBackground(url, transitionMs, easing) {
    const previousBackground = node.style.backgroundImage;
    const hasPrevious =
      previousBackground &&
      previousBackground !== "none" &&
      previousBackground !== `url("${url}")` &&
      previousBackground !== `url(${url})`;

    try {
      node.style.backgroundImage = `url(${url})`;
    } catch {}

    if (!hasPrevious) return;

    const overlay = document.createElement("div");
    overlay.className = "bg-overlay";
    overlay.style.backgroundImage = previousBackground;
    overlay.style.opacity = "1";
    overlay.style.transition = `opacity ${transitionMs}ms ${easing}`;
    node.appendChild(overlay);

    requestAnimationFrame(() => {
      overlay.style.opacity = "0";
    });

    setTimeout(() => {
      overlay.remove();
    }, transitionMs + 100);
  }

  function fadeOutOldArt(url, transitionMs, easing) {
    const previousSrc = node.currentSrc || node.getAttribute("src");
    const hasPrevious = previousSrc && previousSrc !== url;

    if (hasPrevious && parent && getComputedStyle(parent).position === "static") {
      parent.style.position = "relative";
    }

    let overlay = null;
    if (hasPrevious && parent) {
      overlay = document.createElement("img");
      overlay.className = "art-overlay";
      overlay.src = previousSrc;
      overlay.alt = node.alt || "Album Art";
      overlay.style.opacity = "1";
      overlay.style.transition = `opacity ${transitionMs}ms ${easing}`;
      parent.appendChild(overlay);
    }

    try {
      node.src = url;
    } catch {}

    if (!overlay) return;

    requestAnimationFrame(() => {
      overlay.style.opacity = "0";
    });

    setTimeout(() => {
      overlay?.remove();
    }, transitionMs + 100);
  }

  function loadImage(url, isFallback, sourceKey) {
    clearDirectImageError();

    if (lowPowerMode) {
      pending = null;
      if (isBg) {
        node.style.backgroundImage = `url(${url})`;
        if (!isFallback) {
          const checkImage = new Image();
          pending = checkImage;
          checkImage.onload = () => {
            if (pending !== checkImage) return;
            pending = null;
          };
          checkImage.onerror = () => {
            if (pending !== checkImage) return;
            pending = null;
            if (lastSrc === sourceKey) setFallbackDirect();
          };
          checkImage.src = url;
        }
      } else {
        if (!isFallback) {
          directImageError = () => {
            if (lastSrc === sourceKey) setFallbackDirect();
          };
          node.addEventListener("error", directImageError, { once: true });
        }
        node.src = url;
      }
      return;
    }

    const transitionMs = 2800;
    const easing = "cubic-bezier(0.16, 1, 0.3, 1)";
    const img = new Image();
    pending = img;
    img.onload = () => {
      if (pending !== img) return;
      pending = null;

      if (lowPowerMode) {
        if (isBg) {
          node.style.backgroundImage = `url(${url})`;
        } else {
          node.src = url;
        }
        return;
      }

      if (isBg) {
        fadeOutOldBackground(url, transitionMs, easing);
      } else {
        fadeOutOldArt(url, transitionMs, easing);
      }
    };
    img.onerror = () => {
      if (pending !== img) return;
      pending = null;
      if (!isFallback && lastSrc === sourceKey) setFallbackDirect();
    };
    img.src = url;
  }

  function doLoad(newSrc) {
    const sourceKey = typeof newSrc === "string" && newSrc.trim() ? newSrc : null;
    if (sourceKey === lastSrc) return;
    lastSrc = sourceKey;

    const isFallback = !sourceKey;
    const url = isFallback
      ? fallbackSrc
      : `/api/art?thumb=${encodeURIComponent(sourceKey)}`;
    if (url) loadImage(url, isFallback, sourceKey);
  }

  doLoad(src);

  return {
    update(nextParams) {
      src = nextParams?.src;
      if (nextParams?.fallbackSrc !== fallbackSrc) {
        fallbackSrc = nextParams?.fallbackSrc;
        lastSrc = Symbol("fallback-changed");
      }
      isBg = !!nextParams?.isBg;
      lowPowerMode = !!nextParams?.lowPowerMode;
      doLoad(src);
    },
    destroy() {
      pending = null;
      clearDirectImageError();
    },
  };
}
