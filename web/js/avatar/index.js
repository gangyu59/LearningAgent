/* 数字人接口。页面只用这里的 createCast；换别的实现时保持 speak / dispose 即可。
   speech: { text, voice, blob(mp3，浏览器朗读时为空), time(), playing() }，null 表示说完了。
   当前实现是 DH_live mini（web/dh/），每个人物放在一个 iframe 里：它用全局变量，移除 iframe 即可彻底释放。 */
import { h } from "../ui.js";

export const genderOf = voice => (/Keita|Daichi|Naoki/.test(voice || "") ? "male" : "female");

function createAvatar(box, gender) {
  const frame = h("iframe.avatar-frame", { src: `dh/index.html?who=${gender}`, title: "数字人" });
  let speech = null, ready = false;
  const send = () => { if (ready) frame.contentWindow?.postMessage({ blob: speech?.blob || null }, location.origin); };
  const onMessage = e => { if (e.source === frame.contentWindow && e.data === "dh-ready") { ready = true; if (speech) send(); } };
  addEventListener("message", onMessage);
  box.append(frame);
  return {
    speak(s) { if (!s && !speech) return; speech = s; send(); },
    dispose() { removeEventListener("message", onMessage); frame.remove(); },
  };
}

/** genders 按从左到右排。两个人物时按声音的性别决定谁开口；只有一个时都归它。 */
export function createCast(box, genders) {
  const cast = genders.map(g => createAvatar(box, g));
  return {
    speak(speech) {
      const who = !speech ? -1 : genders.length === 1 ? 0 : genders.indexOf(genderOf(speech.voice));
      cast.forEach((a, i) => a.speak(i === who ? speech : null));
    },
    dispose() { cast.forEach(a => a.dispose()); },
  };
}
