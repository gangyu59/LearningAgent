/* 数字人画面（跑在 iframe 里）。父页面负责播放声音，这里只拿同一段声音算嘴形。 */
const asset = new URLSearchParams(location.search).get("who") === "male" ? "assets" : "assets2";
// 两段原视频里人物高低不同，按眼睛的位置拉平
document.getElementById("canvas_video").style.top = asset === "assets" ? "-18%" : "4%";
Object.assign(CONFIG.chromaKey, { similarity: 0.6, smoothness: 0.15, spill: 1 });   // 浅色底上绿边明显，抠得比示例页严
CONFIG.videoSrc = asset + "/01.mp4";
CONFIG.dataSrc = asset + "/combined_data.json.gz";

/** mp3 → 模块要求的 16kHz 单声道 16 位 WAV */
async function toWav(mp3) {
  const pcm = (await new OfflineAudioContext(1, 1, 16000).decodeAudioData(mp3)).getChannelData(0);
  const view = new DataView(new ArrayBuffer(44 + pcm.length * 2));
  const str = (at, s) => [...s].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
  str(0, "RIFF"); view.setUint32(4, 36 + pcm.length * 2, true); str(8, "WAVEfmt ");
  view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, 16000, true); view.setUint32(28, 32000, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true);
  str(36, "data"); view.setUint32(40, pcm.length * 2, true);
  pcm.forEach((v, i) => view.setInt16(44 + i * 2, Math.max(-1, Math.min(1, v)) * 32767, true));
  return view.buffer;
}

let turn = 0, ready = false;
addEventListener("message", async e => {
  if (e.origin !== location.origin || e.source !== parent) return;
  const mine = ++turn;
  if (ready) Module._clearAudio();
  if (!e.data?.blob) return;
  try {
    const wav = await toWav(await e.data.blob.arrayBuffer());
    if (mine !== turn || !ready) return;
    const ptr = Module._malloc(wav.byteLength);
    Module.HEAPU8.set(new Uint8Array(wav), ptr);
    Module._setAudioBuffer(ptr, wav.byteLength);
    Module._free(ptr);
  } catch (err) { console.error(err); }
});

const timer = setInterval(() => {
  if (document.getElementById("startMessage").style.display !== "none") return;
  clearInterval(timer); ready = true;
  parent.postMessage("dh-ready", location.origin);
}, 200);
