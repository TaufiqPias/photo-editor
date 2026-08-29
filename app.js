// ============================================================
//  BG Eraser Pro — Main Application
//  Fully client-side, hostable on GitHub Pages
// ============================================================

let imglyRemoveBackground = null;
let bgRemovalLoadPromise = null;

const BG_REMOVAL_CDN_URLS = [
  "https://esm.sh/@imgly/background-removal@1.4.5?bundle",
  "https://esm.sh/@imgly/background-removal@1.4.5",
  "https://cdn.jsdelivr.net/npm/@imgly/background-removal@1.4.5/+esm",
];

async function loadBgRemovalLib() {
  if (imglyRemoveBackground) return imglyRemoveBackground;
  if (bgRemovalLoadPromise) return bgRemovalLoadPromise;

  bgRemovalLoadPromise = (async () => {
    let lastError;
    for (const url of BG_REMOVAL_CDN_URLS) {
      try {
        console.log("[bg-removal] trying CDN:", url);
        const mod = await import(/* @vite-ignore */ url);
        const fn = mod.default || mod.removeBackground;
        if (!fn) throw new Error("Module loaded but no export found");
        imglyRemoveBackground = fn;
        console.log("[bg-removal] loaded successfully from:", url);
        return imglyRemoveBackground;
      } catch (err) {
        console.warn("[bg-removal] CDN failed:", url, err);
        lastError = err;
      }
    }
    bgRemovalLoadPromise = null;
    throw lastError || new Error("All CDN sources failed");
  })();

  return bgRemovalLoadPromise;
}

// ===== State =====
const state = {
  originalImage: null,
  currentCanvas: null,
  foreground: null,
  background: null,
  bgType: "color",
  bgColor: "#ffffff",
  bgImage: null,
  bgFitMode: "cover",
  history: [],
  historyIndex: -1,
  maxHistory: 30,
  currentTool: "remove-bg",
  cropRect: null,
  isCropping: false,
  aspectRatio: null,
  lockAspect: true,
  originalFilename: "image",
  tuneValues: {
    brightness: 100,
    contrast: 100,
    saturation: 100,
    hue: 0,
    blur: 0,
    opacity: 100,
  },
};

// ===== DOM References =====
const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => document.querySelectorAll(sel);

const dom = {
  fileInput: $("#fileInput"),
  welcomeScreen: $("#welcomeScreen"),
  canvasContainer: $("#canvasContainer"),
  mainCanvas: $("#mainCanvas"),
  checkerboard: $("#checkerboard"),
  cropOverlay: $("#cropOverlay"),
  cropSelection: $("#cropSelection"),
  loadingOverlay: $("#loadingOverlay"),
  loadingText: $("#loadingText"),
  progressFill: $("#progressFill"),
  workspace: $("#workspace"),
  toastContainer: $("#toastContainer"),
  panelRemoveBg: $("#panelRemoveBg"),
  panelReplaceBg: $("#panelReplaceBg"),
  panelCrop: $("#panelCrop"),
  panelResize: $("#panelResize"),
  panelTune: $("#panelTune"),
  panelInfo: $("#panelInfo"),
  infoDimensions: $("#infoDimensions"),
  infoFileSize: $("#infoFileSize"),
  infoFormat: $("#infoFormat"),
  exportModal: $("#exportModal"),
  exportCanvas: $("#exportCanvas"),
  exportFilename: $("#exportFilename"),
  exportFormat: $("#exportFormat"),
  exportQuality: $("#exportQuality"),
  exportQualityLabel: $("#exportQualityLabel"),
  exportQualityGroup: $("#exportQualityGroup"),
  exportSize: $("#exportSize"),
};

const ctx = dom.mainCanvas.getContext("2d");

// ===== Utility Functions =====
function toast(message, type = "info") {
  const el = document.createElement("div");
  el.className = `toast ${type}`;
  el.textContent = message;
  dom.toastContainer.appendChild(el);
  setTimeout(() => {
    el.style.opacity = "0";
    el.style.transform = "translateX(100%)";
    el.style.transition = "0.3s ease";
    setTimeout(() => el.remove(), 300);
  }, 3000);
}

function showLoading(text = "Processing...", progress = null) {
  dom.loadingText.textContent = text;
  dom.loadingOverlay.style.display = "flex";
  if (progress !== null) {
    dom.progressFill.style.width = progress + "%";
  } else {
    dom.progressFill.style.width = "0%";
  }
}

function updateLoading(text, progress) {
  if (text) dom.loadingText.textContent = text;
  if (progress !== null && progress !== undefined) {
    dom.progressFill.style.width = progress + "%";
  }
}

function hideLoading() {
  dom.loadingOverlay.style.display = "none";
}

function formatBytes(bytes) {
  if (bytes < 1024) return bytes + " B";
  if (bytes < 1048576) return (bytes / 1024).toFixed(1) + " KB";
  return (bytes / 1048576).toFixed(1) + " MB";
}

// ===== History (Undo/Redo) =====
function saveState() {
  const dataUrl = dom.mainCanvas.toDataURL("image/png");
  state.history = state.history.slice(0, state.historyIndex + 1);
  state.history.push(dataUrl);
  if (state.history.length > state.maxHistory) {
    state.history.shift();
  }
  state.historyIndex = state.history.length - 1;
}

function undo() {
  if (state.historyIndex <= 0) return;
  state.historyIndex--;
  restoreState(state.history[state.historyIndex]);
  toast("Undo", "info");
}

function redo() {
  if (state.historyIndex >= state.history.length - 1) return;
  state.historyIndex++;
  restoreState(state.history[state.historyIndex]);
  toast("Redo", "info");
}

function restoreState(dataUrl) {
  const img = new Image();
  img.onload = () => {
    dom.mainCanvas.width = img.width;
    dom.mainCanvas.height = img.height;
    ctx.clearRect(0, 0, img.width, img.height);
    ctx.drawImage(img, 0, 0);
    state.currentCanvas = dom.mainCanvas;
    updateInfo();
    fitCanvasToView();
  };
  img.src = dataUrl;
}

// ===== Canvas Display =====
function fitCanvasToView() {
  const container = dom.workspace;
  const maxW = container.clientWidth - 48;
  const maxH = container.clientHeight - 48;
  const cw = dom.mainCanvas.width;
  const ch = dom.mainCanvas.height;
  if (cw === 0 || ch === 0) return;
  const scale = Math.min(maxW / cw, maxH / ch, 1);
  const displayW = Math.round(cw * scale);
  const displayH = Math.round(ch * scale);
  dom.mainCanvas.style.width = displayW + "px";
  dom.mainCanvas.style.height = displayH + "px";
  dom.checkerboard.style.width = displayW + "px";
  dom.checkerboard.style.height = displayH + "px";
}

function updateInfo() {
  dom.infoDimensions.textContent = `${dom.mainCanvas.width} × ${dom.mainCanvas.height}`;
  try {
    const dataUrl = dom.mainCanvas.toDataURL("image/png");
    const size = Math.round(
      (dataUrl.length - "data:image/png;base64,".length) * 0.75,
    );
    dom.infoFileSize.textContent = formatBytes(size);
  } catch (e) {
    dom.infoFileSize.textContent = "—";
  }
  dom.infoFormat.textContent = "PNG (RGBA)";
}

// ===== Image Loading =====
function loadImage(file) {
  if (!file || !file.type.startsWith("image/")) {
    toast("Please select a valid image file", "error");
    return;
  }
  showLoading("Loading image...");
  const reader = new FileReader();
  reader.onload = (e) => {
    const img = new Image();
    img.onload = () => {
      state.originalImage = img;
      state.foreground = null;
      state.background = null;

      const rawName = file.name || "image";
      const lastDot = rawName.lastIndexOf(".");
      state.originalFilename =
        lastDot > 0 ? rawName.substring(0, lastDot) : rawName;

      dom.mainCanvas.width = img.width;
      dom.mainCanvas.height = img.height;
      ctx.clearRect(0, 0, img.width, img.height);
      ctx.drawImage(img, 0, 0);

      dom.welcomeScreen.style.display = "none";
      dom.canvasContainer.style.display = "flex";

      state.history = [];
      state.historyIndex = -1;
      saveState();
      updateInfo();
      fitCanvasToView();
      hideLoading();
      toast("Image loaded successfully", "success");
      resetTuneValues();
    };
    img.onerror = () => {
      hideLoading();
      toast("Failed to load image", "error");
    };
    img.src = e.target.result;
  };
  reader.readAsDataURL(file);
}

// ===== Background Removal =====
async function removeBackground() {
  if (!state.originalImage && dom.mainCanvas.width === 0) {
    toast("Please open an image first", "error");
    return;
  }
  showLoading("Removing background...", 10);
  updateLoading("Loading AI library...", 12);

  try {
    if (!imglyRemoveBackground) {
      await loadBgRemovalLib();
    }
  } catch (err) {
    console.error(
      "Failed to load background-removal library from all CDN sources:",
      err,
    );
    hideLoading();
    toast(
      "Couldn't load the AI library from any source (esm.sh or jsdelivr). Try refreshing, or check the browser console (F12) for the exact error.",
      "error",
    );
    return;
  }

  updateLoading("Preparing AI model (first run downloads ~40MB)...", 15);

  try {
    const blob = await new Promise((resolve) => {
      dom.mainCanvas.toBlob(resolve, "image/png");
    });
    updateLoading("Running AI background removal...", 30);

    const resultBlob = await imglyRemoveBackground(blob, {
      progress: (key, current, total) => {
        const pct = Math.round((current / total) * 60) + 30;
        updateLoading(
          `Processing... ${Math.round((current / total) * 100)}%`,
          pct,
        );
      },
      output: {
        format: "image/png",
        quality: 1.0,
      },
    });

    updateLoading("Finalizing...", 95);

    const resultUrl = URL.createObjectURL(resultBlob);
    const resultImg = new Image();
    resultImg.onload = () => {
      dom.mainCanvas.width = resultImg.width;
      dom.mainCanvas.height = resultImg.height;
      ctx.clearRect(0, 0, resultImg.width, resultImg.height);
      ctx.drawImage(resultImg, 0, 0);
      state.foreground = resultImg;
      saveState();
      updateInfo();
      fitCanvasToView();
      hideLoading();
      URL.revokeObjectURL(resultUrl);
      toast("Background removed successfully!", "success");
    };
    resultImg.src = resultUrl;
  } catch (err) {
    console.error(err);
    hideLoading();
    toast("Background removal failed: " + err.message, "error");
  }
}

// ===== Background Replacement =====
function applyBackground() {
  if (!state.foreground) {
    toast("Remove the background first before replacing it", "error");
    return;
  }
  const w = state.foreground.width || dom.mainCanvas.width;
  const h = state.foreground.height || dom.mainCanvas.height;
  dom.mainCanvas.width = w;
  dom.mainCanvas.height = h;
  ctx.clearRect(0, 0, w, h);

  if (state.bgType === "color") {
    if (state.bgColor === "transparent") {
      // Leave transparent
    } else {
      ctx.fillStyle = state.bgColor;
      ctx.fillRect(0, 0, w, h);
    }
  } else if (state.bgType === "image" && state.bgImage) {
    drawBackgroundImage(w, h);
  }

  ctx.drawImage(state.foreground, 0, 0, w, h);
  saveState();
  updateInfo();
  fitCanvasToView();
  toast("Background applied!", "success");
}

function drawBackgroundImage(canvasW, canvasH) {
  const bgImg = state.bgImage;
  const iw = bgImg.width;
  const ih = bgImg.height;

  if (state.bgFitMode === "stretch") {
    ctx.drawImage(bgImg, 0, 0, canvasW, canvasH);
  } else if (state.bgFitMode === "cover") {
    const scale = Math.max(canvasW / iw, canvasH / ih);
    const sw = canvasW / scale;
    const sh = canvasH / scale;
    const sx = (iw - sw) / 2;
    const sy = (ih - sh) / 2;
    ctx.drawImage(bgImg, sx, sy, sw, sh, 0, 0, canvasW, canvasH);
  } else {
    const scale = Math.min(canvasW / iw, canvasH / ih);
    const dw = iw * scale;
    const dh = ih * scale;
    const dx = (canvasW - dw) / 2;
    const dy = (canvasH - dh) / 2;
    ctx.drawImage(bgImg, dx, dy, dw, dh);
  }
}

// ===== Crop =====
let cropState = {
  dragging: false,
  handle: null,
  startX: 0,
  startY: 0,
  rect: null,
};

function enterCropMode() {
  dom.cropOverlay.style.display = "block";
  const canvasRect = dom.mainCanvas.getBoundingClientRect();
  const overlayRect = dom.cropOverlay.getBoundingClientRect();
  const canvasX = canvasRect.left - overlayRect.left;
  const canvasY = canvasRect.top - overlayRect.top;
  const cw = dom.mainCanvas.clientWidth;
  const ch = dom.mainCanvas.clientHeight;
  const margin = 20;

  cropState.rect = {
    x: canvasX + margin,
    y: canvasY + margin,
    w: cw - margin * 2,
    h: ch - margin * 2,
  };
  updateCropSelection();
}

function exitCropMode() {
  dom.cropOverlay.style.display = "none";
  cropState.rect = null;
}

function updateCropSelection() {
  if (!cropState.rect) return;
  const r = cropState.rect;
  dom.cropSelection.style.left = r.x + "px";
  dom.cropSelection.style.top = r.y + "px";
  dom.cropSelection.style.width = r.w + "px";
  dom.cropSelection.style.height = r.h + "px";
}

function applyCrop() {
  if (!cropState.rect) return;
  const displayW = dom.mainCanvas.clientWidth;
  const displayH = dom.mainCanvas.clientHeight;
  const r = cropState.rect;

  const canvasRect = dom.mainCanvas.getBoundingClientRect();
  const overlayRect = dom.cropOverlay.getBoundingClientRect();
  const offsetX = canvasRect.left - overlayRect.left;
  const offsetY = canvasRect.top - overlayRect.top;

  const scaleX = dom.mainCanvas.width / displayW;
  const scaleY = dom.mainCanvas.height / displayH;
  const sx = Math.round((r.x - offsetX) * scaleX);
  const sy = Math.round((r.y - offsetY) * scaleY);
  const sw = Math.round(r.w * scaleX);
  const sh = Math.round(r.h * scaleY);

  const clampedX = Math.max(0, Math.min(sx, dom.mainCanvas.width - 1));
  const clampedY = Math.max(0, Math.min(sy, dom.mainCanvas.height - 1));
  const clampedW = Math.min(sw, dom.mainCanvas.width - clampedX);
  const clampedH = Math.min(sh, dom.mainCanvas.height - clampedY);

  if (clampedW < 2 || clampedH < 2) {
    toast("Crop area too small", "error");
    return;
  }

  const imageData = ctx.getImageData(clampedX, clampedY, clampedW, clampedH);
  dom.mainCanvas.width = clampedW;
  dom.mainCanvas.height = clampedH;
  ctx.putImageData(imageData, 0, 0);

  if (state.foreground) {
    state.foreground = null;
  }

  saveState();
  updateInfo();
  fitCanvasToView();
  exitCropMode();
  toast("Image cropped!", "success");
}

// Crop mouse handlers
function initCropHandlers() {
  const overlay = dom.cropOverlay;

  overlay.addEventListener("mousedown", (e) => {
    const rect = overlay.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const handle = e.target.dataset?.handle;

    if (handle) {
      cropState.dragging = true;
      cropState.handle = handle;
      cropState.startX = x;
      cropState.startY = y;
      cropState.startRect = { ...cropState.rect };
      e.preventDefault();
      return;
    }

    const r = cropState.rect;
    if (r && x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h) {
      cropState.dragging = true;
      cropState.handle = "move";
      cropState.startX = x;
      cropState.startY = y;
      cropState.startRect = { ...r };
      e.preventDefault();
      return;
    }

    cropState.dragging = true;
    cropState.handle = "new";
    cropState.startX = x;
    cropState.startY = y;
    cropState.rect = { x, y, w: 0, h: 0 };
    e.preventDefault();
  });

  document.addEventListener("mousemove", (e) => {
    if (!cropState.dragging) return;
    const rect = dom.cropOverlay.getBoundingClientRect();
    const x = Math.max(0, Math.min(e.clientX - rect.left, rect.width));
    const y = Math.max(0, Math.min(e.clientY - rect.top, rect.height));
    const dx = x - cropState.startX;
    const dy = y - cropState.startY;
    const sr = cropState.startRect;
    const aspect = state.aspectRatio;

    let newRect;
    if (cropState.handle === "new") {
      let w = x - cropState.startX;
      let h = y - cropState.startY;
      let nx = cropState.startX;
      let ny = cropState.startY;
      if (aspect) {
        h = w / aspect;
        if (y < cropState.startY) {
          h = -Math.abs(h);
        }
      }
      newRect = {
        x: w < 0 ? nx + w : nx,
        y: h < 0 ? ny + h : ny,
        w: Math.abs(w),
        h: Math.abs(h),
      };
    } else if (cropState.handle === "move") {
      newRect = {
        x: sr.x + dx,
        y: sr.y + dy,
        w: sr.w,
        h: sr.h,
      };
    } else {
      newRect = { ...sr };
      const h = cropState.handle;
      if (h.includes("w")) {
        newRect.x = sr.x + dx;
        newRect.w = sr.w - dx;
      }
      if (h.includes("e")) {
        newRect.w = sr.w + dx;
      }
      if (h.includes("n")) {
        newRect.y = sr.y + dy;
        newRect.h = sr.h - dy;
      }
      if (h.includes("s")) {
        newRect.h = sr.h + dy;
      }
      if (newRect.w < 10) newRect.w = 10;
      if (newRect.h < 10) newRect.h = 10;
      if (aspect) {
        if (h === "n" || h === "s") {
          newRect.w = newRect.h * aspect;
        } else {
          newRect.h = newRect.w / aspect;
        }
      }
    }

    const bounds = dom.cropOverlay.getBoundingClientRect();
    newRect.x = Math.max(0, Math.min(newRect.x, bounds.width - 10));
    newRect.y = Math.max(0, Math.min(newRect.y, bounds.height - 10));
    newRect.w = Math.min(newRect.w, bounds.width - newRect.x);
    newRect.h = Math.min(newRect.h, bounds.height - newRect.y);

    cropState.rect = newRect;
    updateCropSelection();
  });

  document.addEventListener("mouseup", () => {
    cropState.dragging = false;
    cropState.handle = null;
  });
}

// ===== Resize =====
function applyResize() {
  const w = parseInt($("#resizeWidth").value);
  const h = parseInt($("#resizeHeight").value);
  if (!w || !h || w < 1 || h < 1) {
    toast("Please enter valid dimensions", "error");
    return;
  }
  if (w > 8000 || h > 8000) {
    toast("Maximum dimension is 8000px", "error");
    return;
  }

  const tempCanvas = document.createElement("canvas");
  const tempCtx = tempCanvas.getContext("2d");
  tempCanvas.width = dom.mainCanvas.width;
  tempCanvas.height = dom.mainCanvas.height;
  tempCtx.drawImage(dom.mainCanvas, 0, 0);

  dom.mainCanvas.width = w;
  dom.mainCanvas.height = h;
  ctx.clearRect(0, 0, w, h);
  ctx.drawImage(
    tempCanvas,
    0,
    0,
    tempCanvas.width,
    tempCanvas.height,
    0,
    0,
    w,
    h,
  );

  if (state.foreground) {
    const fgTempCanvas = document.createElement("canvas");
    const fgTempCtx = fgTempCanvas.getContext("2d");
    fgTempCanvas.width = state.foreground.width;
    fgTempCanvas.height = state.foreground.height;
    fgTempCtx.drawImage(state.foreground, 0, 0);

    const newFgCanvas = document.createElement("canvas");
    const newFgCtx = newFgCanvas.getContext("2d");
    newFgCanvas.width = w;
    newFgCanvas.height = h;
    newFgCtx.drawImage(
      fgTempCanvas,
      0,
      0,
      fgTempCanvas.width,
      fgTempCanvas.height,
      0,
      0,
      w,
      h,
    );

    const fgImg = new Image();
    fgImg.onload = () => {
      state.foreground = fgImg;
    };
    fgImg.src = newFgCanvas.toDataURL();
  }

  saveState();
  updateInfo();
  fitCanvasToView();

  state.resizeBaseWidth = w;
  state.resizeBaseHeight = h;
  $("#resizeScale").value = 100;
  $("#resizeScaleLabel").textContent = "100%";
  toast(`Resized to ${w}×${h}`, "success");
}

// ===== Tune / Adjust =====
function applyTune() {
  const t = state.tuneValues;
  const tempCanvas = document.createElement("canvas");
  const tempCtx = tempCanvas.getContext("2d");
  tempCanvas.width = dom.mainCanvas.width;
  tempCanvas.height = dom.mainCanvas.height;
  tempCtx.filter = [
    `brightness(${t.brightness}%)`,
    `contrast(${t.contrast}%)`,
    `saturate(${t.saturation}%)`,
    `hue-rotate(${t.hue}deg)`,
    `blur(${t.blur}px)`,
    `opacity(${t.opacity}%)`,
  ].join(" ");
  tempCtx.drawImage(dom.mainCanvas, 0, 0);

  ctx.clearRect(0, 0, dom.mainCanvas.width, dom.mainCanvas.height);
  ctx.drawImage(tempCanvas, 0, 0);
  saveState();
  resetTuneValues();
  toast("Adjustments applied!", "success");
}

function resetTuneValues() {
  state.tuneValues = {
    brightness: 100,
    contrast: 100,
    saturation: 100,
    hue: 0,
    blur: 0,
    opacity: 100,
  };
  $("#sliderBrightness").value = 100;
  $("#sliderContrast").value = 100;
  $("#sliderSaturation").value = 100;
  $("#sliderHue").value = 0;
  $("#sliderBlur").value = 0;
  $("#sliderOpacity").value = 100;
  updateTuneLabels();
  updateCanvasFilter();
}

function updateTuneLabels() {
  const t = state.tuneValues;
  $("#valBrightness").textContent = t.brightness + "%";
  $("#valContrast").textContent = t.contrast + "%";
  $("#valSaturation").textContent = t.saturation + "%";
  $("#valHue").textContent = t.hue + "°";
  $("#valBlur").textContent = t.blur + "px";
  $("#valOpacity").textContent = t.opacity + "%";
}

function updateCanvasFilter() {
  const t = state.tuneValues;
  dom.mainCanvas.style.filter = [
    `brightness(${t.brightness}%)`,
    `contrast(${t.contrast}%)`,
    `saturate(${t.saturation}%)`,
    `hue-rotate(${t.hue}deg)`,
    `blur(${t.blur}px)`,
    `opacity(${t.opacity}%)`,
  ].join(" ");
}

// ===== Export =====
function openExportModal() {
  dom.exportModal.style.display = "flex";
  dom.exportFilename.value = `BG Eraser Pro - ${state.originalFilename}`;
  updateExportPreview();
}

function closeExportModal() {
  dom.exportModal.style.display = "none";
}

function updateExportPreview() {
  const format = dom.exportFormat.value;
  const quality = parseInt(dom.exportQuality.value) / 100;
  dom.exportQualityGroup.style.display = format === "png" ? "none" : "block";

  const previewCanvas = dom.exportCanvas;
  previewCanvas.width = dom.mainCanvas.width;
  previewCanvas.height = dom.mainCanvas.height;
  const pCtx = previewCanvas.getContext("2d");

  if (format === "jpeg") {
    pCtx.fillStyle = "#ffffff";
    pCtx.fillRect(0, 0, previewCanvas.width, previewCanvas.height);
  }

  const t = state.tuneValues;
  pCtx.filter = [
    `brightness(${t.brightness}%)`,
    `contrast(${t.contrast}%)`,
    `saturate(${t.saturation}%)`,
    `hue-rotate(${t.hue}deg)`,
    `blur(${t.blur}px)`,
    `opacity(${t.opacity}%)`,
  ].join(" ");
  pCtx.drawImage(dom.mainCanvas, 0, 0);
  pCtx.filter = "none";

  const mimeType =
    format === "jpeg"
      ? "image/jpeg"
      : format === "webp"
        ? "image/webp"
        : "image/png";

  previewCanvas.toBlob(
    (blob) => {
      if (blob) {
        dom.exportSize.textContent = formatBytes(blob.size);
      }
    },
    mimeType,
    quality,
  );
}

function downloadExport() {
  const format = dom.exportFormat.value;
  const quality = parseInt(dom.exportQuality.value) / 100;
  const filename = dom.exportFilename.value || "image";
  const mimeType =
    format === "jpeg"
      ? "image/jpeg"
      : format === "webp"
        ? "image/webp"
        : "image/png";
  const ext = format === "jpeg" ? "jpg" : format;

  const exportCanvas = document.createElement("canvas");
  const exportCtx = exportCanvas.getContext("2d");
  exportCanvas.width = dom.mainCanvas.width;
  exportCanvas.height = dom.mainCanvas.height;

  if (format === "jpeg") {
    exportCtx.fillStyle = "#ffffff";
    exportCtx.fillRect(0, 0, exportCanvas.width, exportCanvas.height);
  }

  const t = state.tuneValues;
  exportCtx.filter = [
    `brightness(${t.brightness}%)`,
    `contrast(${t.contrast}%)`,
    `saturate(${t.saturation}%)`,
    `hue-rotate(${t.hue}deg)`,
    `blur(${t.blur}px)`,
    `opacity(${t.opacity}%)`,
  ].join(" ");
  exportCtx.drawImage(dom.mainCanvas, 0, 0);

  exportCanvas.toBlob(
    (blob) => {
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${filename}.${ext}`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      closeExportModal();
      toast(`Exported as ${filename}.${ext}`, "success");
    },
    mimeType,
    quality,
  );
}

// ===== Tool Switching =====
function switchTool(toolName) {
  state.currentTool = toolName;
  $$(".tool-btn").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.tool === toolName);
  });
  $$(".sidebar-right .panel").forEach((p) => (p.style.display = "none"));

  switch (toolName) {
    case "remove-bg":
      dom.panelRemoveBg.style.display = "block";
      exitCropMode();
      break;
    case "replace-bg":
      dom.panelReplaceBg.style.display = "block";
      exitCropMode();
      break;
    case "crop":
      dom.panelCrop.style.display = "block";
      enterCropMode();
      break;
    case "resize":
      dom.panelResize.style.display = "block";
      exitCropMode();
      const currentW = dom.mainCanvas.width;
      const currentH = dom.mainCanvas.height;
      state.resizeBaseWidth = currentW;
      state.resizeBaseHeight = currentH;
      $("#resizeWidth").value = currentW;
      $("#resizeHeight").value = currentH;
      $("#resizeScale").value = 100;
      $("#resizeScaleLabel").textContent = "100%";
      break;
    case "tune":
      dom.panelTune.style.display = "block";
      exitCropMode();
      break;
  }
  dom.panelInfo.style.display = "block";
}

// ============================================================
// 📱 MOBILE DRAWER TOGGLE (NEW)
// ============================================================
function initMobileDrawers() {
  const leftSidebar = document.querySelector(".sidebar-left");
  const rightSidebar = document.querySelector(".sidebar-right");
  const toggleLeft = document.querySelector(".menu-toggle-left");
  const toggleRight = document.querySelector(".menu-toggle-right");
  const backdrop = document.getElementById("drawerBackdrop");

  // Gracefully exit if any element is missing (e.g., old HTML)
  if (!toggleLeft || !toggleRight || !backdrop) {
    console.warn("[mobile-drawer] Missing toggle or backdrop element");
    return;
  }

  function closeDrawers() {
    leftSidebar?.classList.remove("open");
    rightSidebar?.classList.remove("open");
    backdrop.classList.remove("active");
  }

  function openLeftDrawer() {
    const isOpen = leftSidebar.classList.toggle("open");
    rightSidebar.classList.remove("open");
    backdrop.classList.toggle("active", isOpen);
  }

  function openRightDrawer() {
    const isOpen = rightSidebar.classList.toggle("open");
    leftSidebar.classList.remove("open");
    backdrop.classList.toggle("active", isOpen);
  }

  toggleLeft.addEventListener("click", (e) => {
    e.stopPropagation();
    openLeftDrawer();
  });

  toggleRight.addEventListener("click", (e) => {
    e.stopPropagation();
    openRightDrawer();
  });

  backdrop.addEventListener("click", closeDrawers);

  // Auto-close drawer when a tool is clicked (mobile UX)
  document.querySelectorAll(".tool-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (window.innerWidth <= 600) {
        closeDrawers();
      }
    });
  });

  // Close on Escape key
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      closeDrawers();
    }
  });

  // Close drawers when resizing past mobile breakpoint
  window.addEventListener("resize", () => {
    if (window.innerWidth > 600) {
      closeDrawers();
    }
  });
}

// ===== Event Listeners =====
function initEventListeners() {
  ["dragenter", "dragover", "dragleave", "drop"].forEach((eventName) => {
    document.addEventListener(
      eventName,
      (e) => {
        e.preventDefault();
        e.stopPropagation();
      },
      false,
    );
  });

  $("#btnOpen").addEventListener("click", (e) => {
    e.preventDefault();
    dom.fileInput.click();
  });

  $("#btnWelcomeOpen").addEventListener("click", (e) => {
    e.preventDefault();
    dom.fileInput.click();
  });

  dom.fileInput.addEventListener("change", (e) => {
    const file = e.target.files && e.target.files[0];
    if (file) {
      console.log("[upload] File selected:", file.name, file.type, file.size);
      loadImage(file);
    }
    e.target.value = "";
  });

  let dragCounter = 0;
  document.addEventListener(
    "dragenter",
    (e) => {
      if (
        e.dataTransfer &&
        e.dataTransfer.types &&
        e.dataTransfer.types.indexOf("Files") !== -1
      ) {
        dragCounter++;
        dom.workspace.classList.add("drag-active");
      }
    },
    false,
  );

  document.addEventListener(
    "dragleave",
    (e) => {
      dragCounter--;
      if (dragCounter <= 0) {
        dragCounter = 0;
        dom.workspace.classList.remove("drag-active");
      }
    },
    false,
  );

  document.addEventListener(
    "drop",
    (e) => {
      e.preventDefault();
      dragCounter = 0;
      dom.workspace.classList.remove("drag-active");
      const file =
        e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (file) {
        console.log("[drop] File dropped:", file.name, file.type, file.size);
        loadImage(file);
      } else {
        console.warn("[drop] No file in drop event");
      }
    },
    false,
  );

  $("#btnUndo").addEventListener("click", undo);
  $("#btnRedo").addEventListener("click", redo);
  $("#btnReset").addEventListener("click", () => {
    if (!state.originalImage) return;
    dom.mainCanvas.width = state.originalImage.width;
    dom.mainCanvas.height = state.originalImage.height;
    ctx.clearRect(0, 0, dom.mainCanvas.width, dom.mainCanvas.height);
    ctx.drawImage(state.originalImage, 0, 0);
    state.foreground = null;
    state.background = null;
    saveState();
    updateInfo();
    fitCanvasToView();
    resetTuneValues();
    toast("Reset to original", "info");
  });

  $("#btnExport").addEventListener("click", openExportModal);
  $("#btnCloseExport").addEventListener("click", closeExportModal);
  $("#btnCancelExport").addEventListener("click", closeExportModal);
  $("#btnDownload").addEventListener("click", downloadExport);

  dom.exportFormat.addEventListener("change", updateExportPreview);
  dom.exportQuality.addEventListener("input", () => {
    dom.exportQualityLabel.textContent = dom.exportQuality.value + "%";
    updateExportPreview();
  });

  $$(".tool-btn").forEach((btn) => {
    btn.addEventListener("click", () => switchTool(btn.dataset.tool));
  });

  $("#btnRemoveBg").addEventListener("click", removeBackground);

  $$(".tab-btn[data-bg-type]").forEach((btn) => {
    btn.addEventListener("click", () => {
      $$(".tab-btn[data-bg-type]").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      state.bgType = btn.dataset.bgType;
      $("#bgColorSection").style.display =
        state.bgType === "color" ? "block" : "none";
      $("#bgImageSection").style.display =
        state.bgType === "image" ? "block" : "none";
    });
  });

  $("#bgColor").addEventListener("input", (e) => {
    state.bgColor = e.target.value;
    $("#bgColorHex").value = e.target.value;
  });

  $("#bgColorHex").addEventListener("change", (e) => {
    const val = e.target.value;
    if (/^#[0-9a-fA-F]{6}$/.test(val)) {
      state.bgColor = val;
      $("#bgColor").value = val;
    }
  });

  $$(".color-swatch").forEach((swatch) => {
    swatch.addEventListener("click", () => {
      $$(".color-swatch").forEach((s) => s.classList.remove("active"));
      swatch.classList.add("active");
      const color = swatch.dataset.color;
      state.bgColor = color;
      if (color !== "transparent") {
        $("#bgColor").value = color;
        $("#bgColorHex").value = color;
      }
    });
  });

  $("#bgImageUpload").addEventListener("click", () =>
    $("#bgImageInput").click(),
  );

  $("#bgImageUpload").addEventListener("drop", (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.dataTransfer.files[0]) loadBgImage(e.dataTransfer.files[0]);
  });

  $("#bgImageInput").addEventListener("change", (e) => {
    if (e.target.files[0]) loadBgImage(e.target.files[0]);
  });

  $("#bgFitMode").addEventListener("change", (e) => {
    state.bgFitMode = e.target.value;
  });

  $("#btnApplyBg").addEventListener("click", applyBackground);

  $("#cropAspect").addEventListener("change", (e) => {
    const val = e.target.value;
    if (val === "free") {
      state.aspectRatio = null;
    } else {
      const [w, h] = val.split(":").map(Number);
      state.aspectRatio = w / h;
    }
  });

  $("#btnApplyCrop").addEventListener("click", applyCrop);
  $("#btnCancelCrop").addEventListener("click", exitCropMode);

  // Resize
  const resizeW = $("#resizeWidth");
  const resizeH = $("#resizeHeight");

  resizeW.addEventListener("input", () => {
    if (state.lockAspect) {
      const ratio = dom.mainCanvas.height / dom.mainCanvas.width;
      resizeH.value = Math.round(parseInt(resizeW.value) * ratio) || "";
    }
  });

  resizeH.addEventListener("input", () => {
    if (state.lockAspect) {
      const ratio = dom.mainCanvas.width / dom.mainCanvas.height;
      resizeW.value = Math.round(parseInt(resizeH.value) * ratio) || "";
    }
  });

  $("#btnLockAspect").addEventListener("click", () => {
    state.lockAspect = !state.lockAspect;
    $("#btnLockAspect").classList.toggle("locked", state.lockAspect);
  });
  $("#btnLockAspect").classList.add("locked");

  $("#resizeScale").addEventListener("input", (e) => {
    const scale = parseInt(e.target.value);
    $("#resizeScaleLabel").textContent = scale + "%";
    const baseW = state.resizeBaseWidth || dom.mainCanvas.width;
    const baseH = state.resizeBaseHeight || dom.mainCanvas.height;
    const newW = Math.round((baseW * scale) / 100);
    const newH = Math.round((baseH * scale) / 100);
    $("#resizeWidth").value = newW;
    $("#resizeHeight").value = newH;
  });

  $("#btnApplyResize").addEventListener("click", applyResize);

  $$(".preset-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      resizeW.value = btn.dataset.w;
      resizeH.value = btn.dataset.h;
    });
  });

  // Tune sliders
  const tuneSliders = {
    sliderBrightness: "brightness",
    sliderContrast: "contrast",
    sliderSaturation: "saturation",
    sliderHue: "hue",
    sliderBlur: "blur",
    sliderOpacity: "opacity",
  };

  Object.entries(tuneSliders).forEach(([sliderId, key]) => {
    $(`#${sliderId}`).addEventListener("input", (e) => {
      state.tuneValues[key] = parseInt(e.target.value);
      updateTuneLabels();
      updateCanvasFilter();
    });
  });

  $("#btnApplyTune").addEventListener("click", applyTune);
  $("#btnResetTune").addEventListener("click", () => {
    resetTuneValues();
    toast("Adjustments reset", "info");
  });

  // Keyboard shortcuts
  document.addEventListener("keydown", (e) => {
    if (e.target.tagName === "INPUT" || e.target.tagName === "TEXTAREA") return;
    if (e.ctrlKey || e.metaKey) {
      if (e.key === "z" && !e.shiftKey) {
        e.preventDefault();
        undo();
      }
      if ((e.key === "z" && e.shiftKey) || e.key === "y") {
        e.preventDefault();
        redo();
      }
      if (e.key === "e") {
        e.preventDefault();
        openExportModal();
      }
      if (e.key === "o") {
        e.preventDefault();
        dom.fileInput.click();
      }
    }
    if (e.key === "Escape") {
      closeExportModal();
      if (state.currentTool === "crop") exitCropMode();
    }
  });

  window.addEventListener("resize", () => {
    if (dom.mainCanvas.width > 0) fitCanvasToView();
  });

  dom.exportModal.addEventListener("click", (e) => {
    if (e.target === dom.exportModal) closeExportModal();
  });

  // ===== 📱 Initialize Mobile Drawers =====
  initMobileDrawers();
}

// ===== Background Image Loading =====
function loadBgImage(file) {
  if (!file || !file.type.startsWith("image/")) return;
  const reader = new FileReader();
  reader.onload = (e) => {
    const img = new Image();
    img.onload = () => {
      state.bgImage = img;
      $("#bgImageUpload").innerHTML =
        `<img src="${e.target.result}" style="max-width:100%;max-height:80px;border-radius:4px;" /> <span>Click to change</span>`;
      toast("Background image loaded", "success");
    };
    img.src = e.target.result;
  };
  reader.readAsDataURL(file);
}

// ===== Initialize =====
function init() {
  initEventListeners();
  initCropHandlers();
  switchTool("remove-bg");
  dom.panelInfo.style.display = "block";
}

init();
