import test from "node:test";
import assert from "node:assert/strict";
import { marquee, smoothImage } from "../src/lib/playerActions.js";

function withMockImages(run) {
  const previousImage = globalThis.Image;
  const images = [];
  globalThis.Image = class {
    constructor() {
      images.push(this);
    }
  };
  try {
    run(images);
  } finally {
    globalThis.Image = previousImage;
  }
}

test("smoothImage loads a fallback when the source has no artwork", () => {
  withMockImages((images) => {
    const action = smoothImage(
      { style: {}, parentElement: null },
      { src: "", fallbackSrc: "/assets/fallback1.png" },
    );

    assert.equal(images.length, 1);
    assert.equal(images[0].src, "/assets/fallback1.png");
    action.destroy();
  });
});

test("smoothImage loads a fallback when source artwork fails", () => {
  withMockImages((images) => {
    const node = { style: {}, parentElement: null };
    const action = smoothImage(
      node,
      { src: "/rest/getCoverArt?id=album-1", fallbackSrc: "/assets/fallback2.png" },
    );

    assert.equal(images[0].src, "/api/art?thumb=%2Frest%2FgetCoverArt%3Fid%3Dalbum-1");
    images[0].onerror();
    assert.equal(node.src, "/assets/fallback2.png");
    action.destroy();
  });
});

test("smoothImage uses a fallback after a low-power image load fails", () => {
  withMockImages((images) => {
    const node = {
      style: {},
      parentElement: null,
      addEventListener(_type, handler) {
        this.errorHandler = handler;
      },
      removeEventListener(_type, handler) {
        if (this.errorHandler === handler) this.errorHandler = null;
      },
    };
    const action = smoothImage(
      node,
      {
        src: "/rest/getCoverArt?id=album-1",
        fallbackSrc: "/assets/fallback3.png",
        lowPowerMode: true,
      },
    );

    assert.equal(images.length, 0);
    node.errorHandler();
    assert.equal(node.src, "/assets/fallback3.png");
    action.destroy();
  });
});

test("smoothImage uses the supplied fallback for a low-power background", () => {
  withMockImages((images) => {
    const node = { style: {}, parentElement: null };
    const action = smoothImage(
      node,
      {
        src: null,
        fallbackSrc: "/assets/fallback1_blur.png",
        isBg: true,
        lowPowerMode: true,
      },
    );

    assert.equal(images.length, 0);
    assert.equal(node.style.backgroundImage, "url(/assets/fallback1_blur.png)");
    action.destroy();
  });
});

test("marquee stays disabled when low-power observer callbacks fire", () => {
  const previousResizeObserver = globalThis.ResizeObserver;
  const previousMutationObserver = globalThis.MutationObserver;
  const observers = [];
  class MockObserver {
    constructor(callback) {
      this.callback = callback;
      observers.push(this);
    }
    observe() {}
    disconnect() {}
  }
  globalThis.ResizeObserver = MockObserver;
  globalThis.MutationObserver = MockObserver;

  let animationCount = 0;
  let cancelCount = 0;
  const span = {
    style: { display: "", whiteSpace: "", transform: "" },
    scrollWidth: 200,
    animate() {
      animationCount += 1;
      return { cancel: () => { cancelCount += 1; } };
    },
  };
  const slide = { classList: { contains: () => true } };
  const node = {
    clientWidth: 100,
    querySelector: () => span,
    closest: () => slide,
  };

  try {
    const action = marquee(node, { lowPowerMode: false });
    assert.equal(animationCount, 1);

    action.update({ lowPowerMode: true });
    assert.equal(cancelCount, 1);
    assert.equal(span.style.display, "");
    assert.equal(span.style.whiteSpace, "");

    for (const observer of observers) observer.callback();
    assert.equal(animationCount, 1);
    action.destroy();
  } finally {
    globalThis.ResizeObserver = previousResizeObserver;
    globalThis.MutationObserver = previousMutationObserver;
  }
});

test("marquee can be enabled after starting in low-power mode", () => {
  const previousResizeObserver = globalThis.ResizeObserver;
  const previousMutationObserver = globalThis.MutationObserver;
  class MockObserver {
    constructor() {}
    observe() {}
    disconnect() {}
  }
  globalThis.ResizeObserver = MockObserver;
  globalThis.MutationObserver = MockObserver;

  let animationCount = 0;
  const span = {
    style: { display: "", whiteSpace: "", transform: "" },
    scrollWidth: 200,
    animate() {
      animationCount += 1;
      return { cancel() {} };
    },
  };
  const node = {
    clientWidth: 100,
    querySelector: () => span,
    closest: () => null,
  };

  try {
    const action = marquee(node, { lowPowerMode: true });
    assert.equal(animationCount, 0);

    action.update({ lowPowerMode: false });
    assert.equal(animationCount, 1);
    action.destroy();
  } finally {
    globalThis.ResizeObserver = previousResizeObserver;
    globalThis.MutationObserver = previousMutationObserver;
  }
});
