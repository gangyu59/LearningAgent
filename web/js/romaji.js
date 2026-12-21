/* 假名 → 罗马音（赫本式）。含汉字等无法转换的字符时返回空串。 */
const B = { あ:"a",い:"i",う:"u",え:"e",お:"o",か:"ka",き:"ki",く:"ku",け:"ke",こ:"ko",さ:"sa",し:"shi",す:"su",せ:"se",そ:"so",た:"ta",ち:"chi",つ:"tsu",て:"te",と:"to",な:"na",に:"ni",ぬ:"nu",ね:"ne",の:"no",は:"ha",ひ:"hi",ふ:"fu",へ:"he",ほ:"ho",ま:"ma",み:"mi",む:"mu",め:"me",も:"mo",や:"ya",ゆ:"yu",よ:"yo",ら:"ra",り:"ri",る:"ru",れ:"re",ろ:"ro",わ:"wa",を:"o",ん:"n",が:"ga",ぎ:"gi",ぐ:"gu",げ:"ge",ご:"go",ざ:"za",じ:"ji",ず:"zu",ぜ:"ze",ぞ:"zo",だ:"da",ぢ:"ji",づ:"zu",で:"de",ど:"do",ば:"ba",び:"bi",ぶ:"bu",べ:"be",ぼ:"bo",ぱ:"pa",ぴ:"pi",ぷ:"pu",ぺ:"pe",ぽ:"po",ゔ:"vu",ぁ:"a",ぃ:"i",ぅ:"u",ぇ:"e",ぉ:"o" };
const Y = { ゃ:"a", ゅ:"u", ょ:"o" };
const YY = { き:"ky",ぎ:"gy",し:"sh",じ:"j",ち:"ch",ぢ:"j",に:"ny",ひ:"hy",び:"by",ぴ:"py",み:"my",り:"ry" };
export function toRomaji(text) {
  text = (text || "").replace(/(こんにち|こんばん)は$/, "$1わ");
  const s = [...(text || "").replace(/[\u30a1-\u30f6]/g, c => String.fromCharCode(c.charCodeAt(0) - 0x60))];
  let out = "", dbl = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i], n = s[i + 1];
    if (c === "っ") { dbl = true; continue; }
    let r;
    if (c === "ー") r = out.slice(-1);
    else if (n && Y[n] && YY[c]) { r = YY[c] + (c === "し" || c === "じ" || c === "ち" ? Y[n] : Y[n]); i++; }
    else if (n && Y[n] && B[c]) { r = B[c].slice(0, -1) + "y" + Y[n]; i++; }
    else if (B[c]) r = B[c];
    else if (/[\s・、。]/.test(c)) r = c === "・" ? " " : c;
    else return "";
    if (dbl) { r = (r[0] === "c" ? "t" : r[0]) + r; dbl = false; }
    out += r;
  }
  return out;
}
