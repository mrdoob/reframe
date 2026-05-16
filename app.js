const canvas = document.getElementById("preview");
const ctx = canvas.getContext("2d");
const wrap = document.getElementById("canvas-wrap");
const fileInput = document.getElementById("file");
const filenameEl = document.getElementById("filename");
const exportBtn = document.getElementById("export");
const progress = document.getElementById("progress");
const barFill = document.getElementById("bar-fill");
const progressText = document.getElementById("progress-text");

const controls = {
  viewport: document.getElementById("viewport"),
  bg: document.getElementById("bg"),
  inset: document.getElementById("inset"),
  radius: document.getElementById("radius"),
  bw: document.getElementById("bw"),
  bc: document.getElementById("bc"),
  sblur: document.getElementById("sblur"),
  soy: document.getElementById("soy"),
  sox: document.getElementById("sox"),
  sop: document.getElementById("sop"),
};

const valEls = {
  inset: document.getElementById("inset-val"),
  radius: document.getElementById("radius-val"),
  bw: document.getElementById("bw-val"),
  sblur: document.getElementById("sblur-val"),
  soy: document.getElementById("soy-val"),
  sox: document.getElementById("sox-val"),
  sop: document.getElementById("sop-val"),
};

const video = document.createElement("video");
video.muted = true;
video.loop = true;
video.playsInline = true;

const bgImageBtn = document.getElementById("bg-image-btn");
const bgImageClear = document.getElementById("bg-image-clear");
const bgImageInput = document.getElementById("bg-image-input");
const bgImageName = document.getElementById("bg-image-name");

let currentFile = null;
let bgImage = null;
let videoLoopHandle = null;
let sourceFps = 30;
let fpsSamples = [];
let lastMediaTime = null;

function readState() {
  return {
    viewport: parseInt(controls.viewport.value, 10),
    bg: controls.bg.value,
    inset: parseInt(controls.inset.value, 10),
    radius: parseInt(controls.radius.value, 10),
    border: {
      width: parseInt(controls.bw.value, 10),
      color: controls.bc.value,
    },
    shadow: {
      blur: parseInt(controls.sblur.value, 10),
      ox: parseInt(controls.sox.value, 10),
      oy: parseInt(controls.soy.value, 10),
      opacity: parseInt(controls.sop.value, 10) / 100,
    },
  };
}

const LABEL_SUFFIX = {
  inset: " px", radius: " px", bw: " px",
  sblur: " px", soy: " px", sox: " px",
  sop: "%",
};

function refreshLabels() {
  for (const k in LABEL_SUFFIX) {
    valEls[k].textContent = controls[k].value + LABEL_SUFFIX[k];
  }
}

function applyViewport() {
  canvas.width = canvas.height = parseInt(controls.viewport.value, 10);
}

for (const el of Object.values(controls)) {
  el.addEventListener("input", () => {
    if (el === controls.viewport) applyViewport();
    refreshLabels();
    paint();
  });
}

wrap.addEventListener("click", () => fileInput.click());
fileInput.addEventListener("change", (e) => {
  const f = e.target.files?.[0];
  if (f) loadVideo(f);
});

["dragenter", "dragover"].forEach((ev) =>
  wrap.addEventListener(ev, (e) => {
    e.preventDefault();
    wrap.classList.add("dragover");
  })
);
["dragleave", "drop"].forEach((ev) =>
  wrap.addEventListener(ev, (e) => {
    e.preventDefault();
    wrap.classList.remove("dragover");
  })
);
wrap.addEventListener("drop", (e) => {
  const f = e.dataTransfer.files?.[0];
  if (!f) return;
  if (f.type.startsWith("video/")) loadVideo(f);
  else if (f.type.startsWith("image/")) loadBackgroundImage(f);
});

function loadVideo(file) {
  currentFile = file;
  filenameEl.textContent = file.name;
  if (video.src) URL.revokeObjectURL(video.src);
  video.src = URL.createObjectURL(file);
  video.play().catch(() => {});
  wrap.classList.add("has-video");
  sourceFps = 30;
  fpsSamples = [];
  lastMediaTime = null;
  exportBtn.disabled = !("VideoEncoder" in window);
  if (!("VideoEncoder" in window)) {
    progress.hidden = false;
    progressText.textContent = "VideoEncoder unsupported in this browser.";
  }
  if (videoLoopHandle == null) {
    videoLoopHandle = video.requestVideoFrameCallback(videoLoop);
  }
}

bgImageBtn.addEventListener("click", () => bgImageInput.click());
bgImageInput.addEventListener("change", (e) => {
  const f = e.target.files?.[0];
  if (f) loadBackgroundImage(f);
  bgImageInput.value = "";
});
bgImageClear.addEventListener("click", clearBackgroundImage);

function loadBackgroundImage(file) {
  const img = new Image();
  img.onload = () => {
    if (bgImage?.src) URL.revokeObjectURL(bgImage.src);
    bgImage = img;
    bgImageName.textContent = file.name;
    bgImageClear.hidden = false;
    paint();
  };
  img.onerror = () => {
    URL.revokeObjectURL(img.src);
    bgImageName.textContent = "Failed to load image";
  };
  img.src = URL.createObjectURL(file);
}

function clearBackgroundImage() {
  if (bgImage?.src) URL.revokeObjectURL(bgImage.src);
  bgImage = null;
  bgImageName.textContent = "None";
  bgImageClear.hidden = true;
  paint();
}

function drawCover(g, img, dw, dh) {
  const ar = img.width / img.height;
  const car = dw / dh;
  let w, h, x, y;
  if (ar > car) { h = dh; w = dh * ar; x = (dw - w) / 2; y = 0; }
  else { w = dw; h = dw / ar; x = 0; y = (dh - h) / 2; }
  g.drawImage(img, x, y, w, h);
}

function computeLayout(state, vw, vh) {
  const V = state.viewport;
  const maxW = V - state.inset * 2;
  const maxH = V - state.inset * 2;
  const aspect = vw / vh;
  let w, h;
  if (aspect > maxW / maxH) { w = maxW; h = maxW / aspect; }
  else { h = maxH; w = maxH * aspect; }
  return {
    w: Math.round(w),
    h: Math.round(h),
    x: Math.round((V - w) / 2),
    y: Math.round((V - h) / 2),
  };
}

function paint() {
  const s = readState();
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  if (bgImage) {
    drawCover(ctx, bgImage, canvas.width, canvas.height);
  } else {
    ctx.fillStyle = s.bg;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }

  if (!video.videoWidth) return;

  const L = computeLayout(s, video.videoWidth, video.videoHeight);
  const B = Math.min(s.border.width, Math.floor(Math.min(L.w, L.h) / 2));
  const innerX = L.x + B;
  const innerY = L.y + B;
  const innerW = L.w - 2 * B;
  const innerH = L.h - 2 * B;
  const innerR = Math.max(0, s.radius - B);

  if (s.shadow.opacity > 0) {
    ctx.save();
    ctx.shadowColor = `rgba(0,0,0,${s.shadow.opacity})`;
    ctx.shadowBlur = s.shadow.blur;
    ctx.shadowOffsetX = s.shadow.ox;
    ctx.shadowOffsetY = s.shadow.oy;
    ctx.fillStyle = "#000";
    ctx.beginPath();
    ctx.roundRect(L.x, L.y, L.w, L.h, s.radius);
    ctx.fill();
    ctx.restore();
  }

  if (B > 0) {
    ctx.fillStyle = s.border.color;
    ctx.beginPath();
    ctx.roundRect(L.x, L.y, L.w, L.h, s.radius);
    ctx.fill();
  }

  ctx.save();
  ctx.beginPath();
  ctx.roundRect(innerX, innerY, innerW, innerH, innerR);
  ctx.clip();
  ctx.drawImage(video, innerX, innerY, innerW, innerH);
  ctx.restore();
}

function videoLoop(now, metadata) {
  paint();
  if (metadata && fpsSamples.length < 15) {
    const t = metadata.mediaTime;
    if (lastMediaTime != null && t > lastMediaTime) {
      fpsSamples.push(t - lastMediaTime);
      if (fpsSamples.length >= 10) {
        const sorted = [...fpsSamples].sort((a, b) => a - b);
        const median = sorted[Math.floor(sorted.length / 2)];
        if (median > 0) sourceFps = Math.round(1 / median);
      }
    }
    lastMediaTime = t;
  }
  videoLoopHandle = video.requestVideoFrameCallback(videoLoop);
}

applyViewport();
refreshLabels();
paint();

{
  const img = new Image();
  img.onload = () => {
    bgImage = img;
    bgImageName.textContent = "background.jpg";
    bgImageClear.hidden = false;
    paint();
  };
  img.src = "background.jpg";
}

function nextVideoFrame() {
  return new Promise((resolve) => {
    if (typeof video.requestVideoFrameCallback === "function") {
      video.requestVideoFrameCallback(() => resolve());
    } else {
      const on = () => { video.removeEventListener("seeked", on); resolve(); };
      video.addEventListener("seeked", on);
    }
  });
}

async function seekTo(t) {
  const p = nextVideoFrame();
  video.currentTime = t;
  await p;
}

exportBtn.addEventListener("click", async () => {
  if (!currentFile) return;
  if (!("VideoEncoder" in window)) {
    progressText.textContent = "VideoEncoder not supported.";
    return;
  }
  try {
    exportBtn.disabled = true;
    if (videoLoopHandle != null) {
      video.cancelVideoFrameCallback(videoLoopHandle);
      videoLoopHandle = null;
    }
    video.pause();

    const fps = sourceFps;
    const totalFrames = Math.max(1, Math.floor(video.duration * fps));

    const encodedChunks = [];
    let codecConfig = null;

    const encoder = new VideoEncoder({
      output: (chunk, metadata) => {
        if (metadata?.decoderConfig?.description) {
          codecConfig = new Uint8Array(metadata.decoderConfig.description);
        }
        const data = new Uint8Array(chunk.byteLength);
        chunk.copyTo(data);
        encodedChunks.push({ data, timestamp: chunk.timestamp, type: chunk.type });
      },
      error: (e) => console.error("VideoEncoder error:", e),
    });

    encoder.configure({
      codec: "avc1.640028",
      width: canvas.width,
      height: canvas.height,
      bitrate: 10_000_000,
      framerate: fps,
      avc: { format: "avc" },
    });

    showProgress(`0 / ${totalFrames}`, 0);

    for (let i = 0; i < totalFrames; i++) {
      while (encoder.encodeQueueSize >= 4) {
        await new Promise((r) => setTimeout(r, 1));
      }
      await seekTo(i / fps);
      paint();
      const frame = new VideoFrame(canvas, { timestamp: Math.round(i * 1e6 / fps) });
      encoder.encode(frame, { keyFrame: i % fps === 0 });
      frame.close();
      const p = (i + 1) / totalFrames;
      setProgress(p);
      progressText.textContent = `${i + 1} / ${totalFrames} (${Math.floor(p * 100)}%)`;
    }

    await encoder.flush();
    encoder.close();

    if (!codecConfig) throw new Error("No codec description received.");

    const mp4 = createMP4(encodedChunks, codecConfig, canvas.width, canvas.height, fps);
    const blob = new Blob([mp4], { type: "video/mp4" });
    const url = URL.createObjectURL(blob);

    const a = document.createElement("a");
    a.href = url;
    a.download = currentFile.name.replace(/\.[^.]+$/, "") + "-reframe.mp4";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30_000);

    progressText.textContent = `${totalFrames} / ${totalFrames} (100%) ${formatFileSize(mp4.byteLength)} ✓`;
  } catch (err) {
    console.error(err);
    progressText.textContent = `Error: ${err.message || err}`;
  } finally {
    exportBtn.disabled = false;
    video.play().catch(() => {});
    if (videoLoopHandle == null) {
      videoLoopHandle = video.requestVideoFrameCallback(videoLoop);
    }
  }
});

function showProgress(text, p) {
  progress.hidden = false;
  progressText.textContent = text;
  setProgress(p);
}
function setProgress(p) {
  if (p == null) { barFill.style.width = "0%"; return; }
  barFill.style.width = `${Math.round(Math.max(0, Math.min(1, p)) * 100)}%`;
}

function formatFileSize(sizeB, K = 1024) {
  if (sizeB === 0) return "0B";
  const sizes = [sizeB, sizeB / K, sizeB / K / K].reverse();
  const units = ["B", "KB", "MB"].reverse();
  const index = sizes.findIndex((size) => size >= 1);
  return new Intl.NumberFormat("en-us", { useGrouping: true, maximumFractionDigits: 1 })
    .format(sizes[index]) + units[index];
}

// Minimal MP4 muxer (ported from three.js editor)
const TEXT_ENCODER = new TextEncoder();

function createMP4(chunks, avcC, width, height, fps) {
  const timescale = 90000;
  const frameDuration = timescale / fps;

  const u32 = (v) => new Uint8Array([(v >> 24) & 0xFF, (v >> 16) & 0xFF, (v >> 8) & 0xFF, v & 0xFF]);
  const u16 = (v) => new Uint8Array([(v >> 8) & 0xFF, v & 0xFF]);
  const str = (s) => TEXT_ENCODER.encode(s);
  const concat = (...arrays) => {
    const total = arrays.reduce((s, a) => s + a.length, 0);
    const out = new Uint8Array(total);
    let o = 0;
    for (const a of arrays) { out.set(a, o); o += a.length; }
    return out;
  };
  const box = (type, ...contents) => {
    const data = concat(...contents);
    return concat(u32(data.length + 8), str(type), data);
  };
  const fullBox = (type, version, flags, ...contents) =>
    box(type, new Uint8Array([version, (flags >> 16) & 0xFF, (flags >> 8) & 0xFF, flags & 0xFF]), ...contents);

  const ftyp = box("ftyp", str("isom"), u32(512), str("isom"), str("iso2"), str("avc1"), str("mp41"));

  const sampleSizes = [];
  const syncSamples = [];
  for (let i = 0; i < chunks.length; i++) {
    sampleSizes.push(chunks[i].data.length);
    if (chunks[i].type === "key") syncSamples.push(i + 1);
  }

  let mdatSize = 8;
  for (const c of chunks) mdatSize += c.data.length;

  const avc1 = box("avc1",
    new Uint8Array(6),
    u16(1),
    new Uint8Array(16),
    u16(width), u16(height),
    u32(0x00480000), u32(0x00480000),
    u32(0),
    u16(1),
    new Uint8Array(32),
    u16(0x0018),
    new Uint8Array([0xFF, 0xFF]),
    box("avcC", avcC)
  );

  const stsd = fullBox("stsd", 0, 0, u32(1), avc1);
  const stts = fullBox("stts", 0, 0, u32(1), u32(chunks.length), u32(frameDuration));
  const stsc = fullBox("stsc", 0, 0, u32(1), u32(1), u32(chunks.length), u32(1));

  const stszData = [u32(0), u32(chunks.length)];
  for (const size of sampleSizes) stszData.push(u32(size));
  const stsz = fullBox("stsz", 0, 0, ...stszData);

  const stco = fullBox("stco", 0, 0, u32(1), u32(0));

  const stssData = [u32(syncSamples.length)];
  for (const s of syncSamples) stssData.push(u32(s));
  const stss = fullBox("stss", 0, 0, ...stssData);

  const stbl = box("stbl", stsd, stts, stsc, stsz, stco, stss);

  const dref = fullBox("dref", 0, 0, u32(1), fullBox("url ", 0, 1));
  const dinf = box("dinf", dref);
  const vmhd = fullBox("vmhd", 0, 1, new Uint8Array(8));
  const minf = box("minf", vmhd, dinf, stbl);

  const hdlr = fullBox("hdlr", 0, 0, u32(0), str("vide"), new Uint8Array(12), str("VideoHandler"), new Uint8Array(1));
  const durationInTimescale = chunks.length * frameDuration;
  const mdhd = fullBox("mdhd", 0, 0, u32(0), u32(0), u32(timescale), u32(durationInTimescale), u16(0x55C4), u16(0));
  const mdia = box("mdia", mdhd, hdlr, minf);

  const unityMatrix = concat(
    u32(0x00010000), u32(0), u32(0),
    u32(0), u32(0x00010000), u32(0),
    u32(0), u32(0), u32(0x40000000)
  );

  const tkhd = fullBox("tkhd", 0, 3,
    u32(0), u32(0), u32(1), u32(0),
    u32(durationInTimescale),
    new Uint8Array(8),
    u16(0), u16(0), u16(0), u16(0),
    unityMatrix,
    u32(width << 16), u32(height << 16)
  );

  const trak = box("trak", tkhd, mdia);

  const mvhd = fullBox("mvhd", 0, 0,
    u32(0), u32(0), u32(timescale), u32(durationInTimescale),
    u32(0x00010000), u16(0x0100), new Uint8Array(10),
    unityMatrix,
    new Uint8Array(24), u32(2)
  );

  const moov = box("moov", mvhd, trak);

  // Patch stco with real mdat data offset
  const mdatOffset = ftyp.length + moov.length;
  const moovArray = new Uint8Array(moov);
  for (let i = 0; i < moovArray.length - 16; i++) {
    if (moovArray[i] === 0x73 && moovArray[i + 1] === 0x74 &&
        moovArray[i + 2] === 0x63 && moovArray[i + 3] === 0x6F) {
      const off = mdatOffset + 8;
      moovArray[i + 12] = (off >> 24) & 0xFF;
      moovArray[i + 13] = (off >> 16) & 0xFF;
      moovArray[i + 14] = (off >> 8) & 0xFF;
      moovArray[i + 15] = off & 0xFF;
      break;
    }
  }

  const result = new Uint8Array(ftyp.length + moovArray.length + mdatSize);
  let o = 0;
  result.set(ftyp, o); o += ftyp.length;
  result.set(moovArray, o); o += moovArray.length;
  result.set(u32(mdatSize), o);
  result.set(str("mdat"), o + 4);
  o += 8;
  for (const c of chunks) { result.set(c.data, o); o += c.data.length; }
  return result;
}
