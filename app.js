// Now playing. Sections are marked with "// -----" so you can search for them.

// ----- Settings and shared state -----
const CLIENT_ID = "3560898793d649a7a9892ce6048b897d";
const REDIRECT = location.origin + location.pathname;
const $ = id => document.getElementById(id);
let trackId = null, lines = [], manual = false, playing = false, pos = 0, last = performance.now(), active = -1;

// ----- Spotify login (PKCE, no server or secret needed) -----
const b64 = bytes => btoa(String.fromCharCode(...new Uint8Array(bytes)))
  .replace(/\+/g,"-").replace(/\//g,"_").replace(/=/g,"");

$("login").onclick = async () => {
  const verifier = b64(crypto.getRandomValues(new Uint8Array(64)));
  sessionStorage.setItem("verifier", verifier);
  const challenge = b64(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)));
  location.href = "https://accounts.spotify.com/authorize?" + new URLSearchParams({
    client_id: CLIENT_ID, response_type: "code", redirect_uri: REDIRECT,
    scope: "user-read-currently-playing user-modify-playback-state",
    show_dialog: "true",
    code_challenge_method: "S256", code_challenge: challenge
  });
};

async function getToken(params){
  const res = await fetch("https://accounts.spotify.com/api/token", {
    method: "POST",
    body: new URLSearchParams({ client_id: CLIENT_ID, ...params })
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error_description || data.error);
  localStorage.setItem("token2", data.access_token);
  if (data.refresh_token) localStorage.setItem("refresh", data.refresh_token);
}

// ----- Warped background -----
const canvas = $("bg"), gl = canvas.getContext("webgl");
function shader(type, src){ const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); return s; }
const prog = gl.createProgram();
gl.attachShader(prog, shader(gl.VERTEX_SHADER, "attribute vec2 a;void main(){gl_Position=vec4(a,0,1);}"));
gl.attachShader(prog, shader(gl.FRAGMENT_SHADER, `precision mediump float;
uniform sampler2D img; uniform vec2 res, c; uniform float R, t, asp, scroll, oldAsp, fade, oldScroll;
uniform sampler2D old;
vec3 cover(sampler2D tex, vec2 p, float ratio, float shift){
  float w = min(res.x, res.y * ratio);
  return texture2D(tex, (p - res * .5) / vec2(w, w / ratio) + vec2(.5 + shift, .5)).rgb;
}
void main(){
  vec2 p = vec2(gl_FragCoord.x, res.y - gl_FragCoord.y), v = p - c;
  float r = length(v), d = r / R;
  if (d < 1.0) {
    float a = (1.0 - d) * 1.6 + sin(d * 18.0 - t * 3.0) * .08;
    v = mat2(cos(a), sin(a), -sin(a), cos(a)) * v * (.65 + .35 * d * d * d);
    v += normalize(v + .001) * sin(r * .09 - t * 4.0) * 7.0;
  }
  gl_FragColor = vec4(mix(cover(old, c + v, oldAsp, oldScroll), cover(img, c + v, asp, scroll), fade) * .7, 1);
}`));
gl.linkProgram(prog); gl.useProgram(prog);
gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1,-1,3,-1,-1,3]), gl.STATIC_DRAW);
gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
const textures = [0, 1].map(unit => {
  gl.activeTexture(gl.TEXTURE0 + unit);
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  for (const k of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, k, gl.MIRRORED_REPEAT);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  return tex;
});
const U = n => gl.getUniformLocation(prog, n);
let aspect = 1, oldAspect = 1, warpTime = 0, fade = 1, shown = null;
gl.uniform1i(U("img"), 0); gl.uniform1i(U("old"), 1);
function upload(unit, source){
  gl.activeTexture(gl.TEXTURE0 + unit);
  gl.bindTexture(gl.TEXTURE_2D, textures[unit]);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, source);
}
// The previous picture moves to the second slot so the new one can fade in over it
function texture(source, ratio = source.width / source.height){
  upload(1, shown || source);
  upload(0, source);
  oldAspect = shown ? aspect : ratio;
  aspect = ratio;
  fade = shown ? 0 : 1;
  shown = source;
}
let picture = null;
function tint(img){
  const c = document.createElement("canvas"); c.width = c.height = 32;
  const x = c.getContext("2d"); x.drawImage(img, 0, 0, 32, 32);
  const d = x.getImageData(0, 0, 32, 32).data, bins = {};
  for (let i = 0; i < d.length; i += 4) {
    const rgb = [d[i], d[i+1], d[i+2]], max = Math.max(...rgb), sat = max - Math.min(...rgb);
    const key = rgb.map(v => v >> 6).join();
    const b = bins[key] ||= { score: 0, n: 0, sum: [0,0,0] };
    b.score += 1 + sat * sat * max / 1e5; b.n++; rgb.forEach((v, j) => b.sum[j] += v);
  }
  const best = Object.values(bins).sort((a, b) => b.score - a.score)[0];
  document.body.style.setProperty("--tint", "rgb(" + best.sum.map(v => Math.round(v / best.n)) + ")");
}
function setPhoto(url, ratio){
  const img = new Image();
  img.crossOrigin = "anonymous";
  img.onload = () => {
    const small = document.createElement("canvas");
    small.width = small.height = 1024;
    small.getContext("2d").drawImage(img, 0, 0, small.width, small.height);
    art = { source: small, ratio: ratio || img.width / img.height };
    picture = small;
    tint(small);
  };
  img.src = url;
}
const start = document.createElement("canvas"); start.width = start.height = 256;
const g = start.getContext("2d");
["#3a1c71","#d76d77","#ffaf7b","#1c6e8c"].forEach((c, i) => { g.fillStyle = c; g.fillRect(i * 64, 0, 64, 256); });
texture(start);

// The waiting picture fills the background while nothing is playing
let art = { source: start, ratio: 1 }, idleCat = null, scrolled = 0;
const catImage = new Image();
catImage.onload = () => {
  const c = document.createElement("canvas"); c.width = c.height = 1024;
  c.getContext("2d").drawImage(catImage, 0, 0, 1024, 1024);
  idleCat = { source: c, ratio: catImage.width / catImage.height };
};
catImage.src = "surfer.jpg";

// ----- Animation: warp, word reveal, scroll -----
function frame(now){
  const dt = (now - last) / 1000; last = now;
  if (playing) { pos += dt; warpTime += dt; }
  fade = Math.min(1, fade + dt / 1.2);
  if (canvas.width !== innerWidth || canvas.height !== innerHeight) {
    canvas.width = innerWidth; canvas.height = innerHeight;
    gl.viewport(0, 0, innerWidth, innerHeight);
  }
  const box = $("record");
  gl.uniform2f(U("res"), innerWidth, innerHeight);
  gl.uniform2f(U("c"), box.offsetLeft + box.offsetWidth / 2, box.offsetTop + box.offsetHeight / 2);
  gl.uniform1f(U("R"), box.offsetWidth / 2);
  gl.uniform1f(U("t"), warpTime);
  const idle = !manual && !playing && idleCat, wanted = idle || art;
  document.body.classList.toggle("idle", !!idle);
  if (shown !== wanted.source) {
    gl.uniform1f(U("oldScroll"), scrolled);
    texture(wanted.source, wanted.ratio);
  }
  gl.uniform1f(U("asp"), aspect);
  gl.uniform1f(U("oldAsp"), oldAspect);
  gl.uniform1f(U("fade"), fade);
  scrolled = idle ? 0 : (warpTime * .03) % 2;
  gl.uniform1f(U("scroll"), scrolled);
  gl.drawArrays(gl.TRIANGLES, 0, 3);

  const at = pos + offset;
  progress();
  let current = -1;
  lines.forEach((l, i) => { if (l.time <= at) current = i; });
  [...$("lyrics").children].forEach((p, i) => {
    const l = lines[i], words = p.children;
    const count = Math.ceil((at - l.time) / l.length * words.length);
    p.classList.toggle("now", i === current);
    p.style.setProperty("--d", current < 0 ? 0 : Math.min(Math.abs(i - current), 4));
    [...words].forEach((w, j) => w.classList.toggle("show", j < count));
  });
  const browsing = now < browseUntil;
  if ($("lyrics").classList.contains("browsing") && !browsing) active = -2;
  $("lyrics").classList.toggle("browsing", browsing);
  if (!browsing && current !== active) {
    active = current;
    const p = $("lyrics").children[current];
    if (p) p.scrollIntoView({ behavior: "smooth", block: "center" });
    else $("lyrics").scrollTo({ top: 0 });
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// Scrolling by hand pauses the auto-scroll for 4 seconds
// ----- Manual lyric scrolling -----
let browseUntil = 0;
for (const type of ["wheel", "touchmove"])
  $("lyrics").addEventListener(type, () => browseUntil = performance.now() + 4000, { passive: true });

// ----- Progress bar and lyrics timing -----
let offset = 0, duration = 0, seeking = false;
const clock = t => Math.floor(t / 60) + ":" + String(Math.floor(t % 60)).padStart(2, "0");
function progress(){
  $("progress").hidden = !trackId && !manual;
  for (const id of ["prev", "next", "seek", "time"]) $(id).hidden = manual;
  if (manual || seeking) return;
  const t = Math.min(pos, duration);
  $("seek").max = duration; $("seek").value = t; fill($("seek"));
  $("time").textContent = clock(t) + " / " + clock(duration) + " (-" + clock(duration - t) + ")";
}
function fill(el){
  el.style.setProperty("--p", (el.value - el.min) / (el.max - el.min || 1) * 100 + "%");
}
function setOffset(v){
  offset = +v; $("offset").value = v; fill($("offset"));
  $("offval").textContent = (offset > 0 ? "+" : "") + offset.toFixed(1) + "s";
  active = -2;
}
$("offset").oninput = e => {
  setOffset(e.target.value);
  if (!manual) localStorage.setItem("offset:" + trackId, offset);
};
$("seek").oninput = () => { seeking = true; fill($("seek")); };
$("play").onclick = () => toggle();
$("prev").onclick = () => skip("previous");
$("next").onclick = () => skip("next");
$("seek").onchange = async e => {
  const t = +e.target.value;
  if (await control("PUT", "seek?position_ms=" + Math.round(t * 1000))) pos = t;
  seeking = false;
};

// ----- Play state -----
function setPlaying(on){ playing = on; document.body.classList.toggle("playing", on); $("record").classList.toggle("on", on); }

// Each line: start time, text, and how long its words take to appear
function show(list){
  lines = list.map((l, i) => {
    const words = l.text.split(/\s+/).length, gap = (list[i + 1]?.time ?? l.time + 5) - l.time;
    return { ...l, length: Math.max(.3, Math.min(gap * .85, words * .5)) };
  });
  active = -2;
  $("lyrics").replaceChildren(...lines.map(l => {
    const p = document.createElement("p");
    l.text.split(/\s+/).forEach(word => {
      const w = document.createElement("span");
      w.textContent = word;
      p.append(w, " ");
    });
    return p;
  }));
}
// Untimed text gets an estimated pace
function timed(text){
  let time = 0;
  return text.split("\n").filter(t => t.trim()).map(t => {
    const line = { time, text: t.trim() };
    time += line.text.split(/\s+/).length * .5 + .5;
    return line;
  });
}

// ----- Controls: arm = play/pause, swipe = change song -----
async function control(method, action){
  const res = await fetch("https://api.spotify.com/v1/me/player/" + action, {
    method, headers: { Authorization: "Bearer " + localStorage.getItem("token2") }
  });
  if (res.ok) { clearTimeout(timer); timer = setTimeout(poll, 600); return true; }
  const old = [...$("title").childNodes];
  $("title").textContent = res.status === 404 ? "Open Spotify and start a song first." :
    "Spotify refused (error " + res.status + "). Controls need Premium.";
  setTimeout(() => $("title").replaceChildren(...old), 4000);
  return false;
}
async function toggle(on = !playing){
  if (on === playing) return;
  if (manual || await control("PUT", on ? "play" : "pause")) setPlaying(on);
}
function skip(action){
  if (!manual && localStorage.getItem("token2")) control("POST", action);
}
let armX = 0, swipe = null;
$("arm").onpointerdown = e => { armX = e.clientX; $("arm").setPointerCapture(e.pointerId); };
$("arm").onpointerup = e => {
  const dx = e.clientX - armX;
  toggle(dx < -20 ? true : dx > 20 ? false : !playing);
};
$("arm").onkeydown = e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); toggle(); } };
addEventListener("pointerdown", e => {
  swipe = e.target.closest("#arm, #progress, button, input, textarea, summary") ? null : { x: e.clientX, y: e.clientY };
});
addEventListener("pointerup", e => {
  if (!swipe) return;
  const dx = e.clientX - swipe.x, dy = e.clientY - swipe.y;
  swipe = null;
  if (Math.abs(dx) > 70 && Math.abs(dx) > Math.abs(dy) * 1.5) skip(dx < 0 ? "next" : "previous");
});

// ----- Sleeve animation: the record slides out when the song changes -----
let sleeve = null;
function slideOut(url){
  if (!url || document.hidden || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const ease = { fill: "forwards", easing: "cubic-bezier(.2,.8,.2,1)" };
  const old = sleeve;
  if (old) old.animate({ transform: "translateX(-110vw)" }, { ...ease, duration: 600 }).onfinish = () => old.remove();
  const box = sleeve = document.createElement("div");
  box.className = "sleeve";
  const disc = document.createElement("i"), art = new Image();
  art.src = url; art.alt = "";
  box.append(disc, art);
  document.body.append(box);
  box.animate([{ transform: "translateX(110vw)" }, { transform: "none" }], { ...ease, duration: 700 });
  disc.animate([{ transform: "none" }, { transform: "translateX(48%) rotate(200deg)" }], { ...ease, duration: 1100, delay: 650 });
  box.animate({ opacity: 0 }, { duration: 600, delay: 2800, fill: "forwards" }).onfinish = () => {
    box.remove();
    if (sleeve === box) sleeve = null;
  };
}

// ----- What's playing -----
function signedOut(message){
  localStorage.removeItem("token2"); localStorage.removeItem("refresh");
  $("title").textContent = message;
  $("login").hidden = false; $("logout").hidden = true;
  setPlaying(false);
}
let timer;
async function poll(){
  clearTimeout(timer);
  if (manual) return;
  let wait = 0;
  try {
    const res = await fetch("https://api.spotify.com/v1/me/player/currently-playing", {
      headers: { Authorization: "Bearer " + localStorage.getItem("token2") }
    });
    if (res.status === 429) {
      wait = 30000;
    } else if (res.status === 401) {
      try {
        await getToken({ grant_type: "refresh_token", refresh_token: localStorage.getItem("refresh") });
      } catch (e) {
        if (!(e instanceof TypeError)) return signedOut("Your Spotify login expired. Connect again.");
        throw e;
      }
    } else if (res.status === 403) {
      return signedOut("Spotify refused this account. Check it has access to your app, then connect again.");
    } else if (res.status === 204) {
      $("title").textContent = "Nothing is playing. Press play on Spotify.";
      setPlaying(false);
    } else if (res.ok) {
      const data = await res.json(), song = data.item;
      if (!manual && song && song.album) {
        setPlaying(data.is_playing);
        pos = data.progress_ms / 1000;
        if (song.id !== trackId) {
          trackId = song.id;
          document.body.classList.add("changing");
          setTimeout(() => document.body.classList.remove("changing"), 1300);
          duration = song.duration_ms / 1000;
          $("meta").textContent = [song.album.name, (song.album.release_date || "").slice(0, 4), song.explicit && "Explicit", "33⅓ RPM"].filter(Boolean).join(", ");
          setOffset(localStorage.getItem("offset:" + song.id) || 0);
          setPhoto(song.album.images[0]?.url || "");
          slideOut(song.album.images[0]?.url);
          const name = document.createElement("b"), artist = document.createElement("span");
          name.textContent = song.name;
          artist.textContent = song.artists.map(a => a.name).join(", ");
          $("title").replaceChildren(name, " ", artist);
          loadLyrics(song);
        }
      }
    } else {
      $("title").textContent = "Spotify said no (error " + res.status + "). Check your app settings.";
    }
  } catch (e) {
    $("title").textContent = "Couldn't reach Spotify. Try connecting again.";
  }
  clearTimeout(timer);
  timer = setTimeout(poll, wait || (document.hidden ? 20000 : playing ? 2000 : 8000));
}

// ----- Lyrics (from LRCLIB, a community database) -----
async function loadLyrics(song){
  show([]);
  const id = song.id;
  try {
    const res = await fetch("https://lrclib.net/api/get?" + new URLSearchParams({
      track_name: song.name, artist_name: song.artists[0].name,
      album_name: song.album.name, duration: Math.round(song.duration_ms / 1000)
    }));
    let data = res.ok ? await res.json() : {};
    if (!data.instrumental && !data.syncedLyrics && !data.plainLyrics) data = await search(song);
    if (id !== trackId || manual) return;
    if (data.syncedLyrics) {
      show(data.syncedLyrics.split("\n").map(row => {
        const m = row.match(/^\[(\d+):([\d.]+)\]\s*(.*)/);
        return m && { time: m[1] * 60 + +m[2], text: m[3] || "♪" };
      }).filter(Boolean));
    } else {
      show(timed((data.plainLyrics || "").replace(/^\[[a-z]+:.*\]$/gim, "")));
    }
  } catch (e) {
    show([]);
  }
}

// Looser search: main artist and a title without "(feat. ...)" or "- Remastered"
async function search(song){
  const title = song.name.replace(/\s*[([].*?[)\]]/g, "").split(" - ")[0].trim() || song.name;
  const res = await fetch("https://lrclib.net/api/search?" + new URLSearchParams({ track_name: title, artist_name: song.artists[0].name }));
  if (!res.ok) return {};
  const gap = x => Math.abs(x.duration - song.duration_ms / 1000);
  const found = (await res.json()).sort((a, b) => gap(a) - gap(b));
  // Timestamps are only trusted when the length is close; otherwise use plain words
  return found.find(x => x.syncedLyrics && gap(x) < 5) || { plainLyrics: found.find(x => x.plainLyrics)?.plainLyrics };
}

// ----- Visibility, wake lock, ambient mode -----
let lock = null;
async function keepAwake(){
  try {
    if ($("wake").checked && !document.hidden) lock = await navigator.wakeLock.request("screen");
    else await lock?.release();
  } catch (e) { $("wake").checked = false; }
}
if (!navigator.wakeLock) $("wake").parentElement.hidden = true;
$("wake").onchange = keepAwake;
document.addEventListener("visibilitychange", () => {
  if (document.hidden) return;
  keepAwake();
  if (localStorage.getItem("token2")) poll();
});
const ambient = on => { document.body.classList.toggle("ambient", on); active = -2; };
$("ambient").onclick = () => ambient(true);
$("exit").onclick = () => ambient(false);
addEventListener("keydown", e => e.key === "Escape" && ambient(false));

// ----- Snapshot -----
$("share").onclick = () => {
  gl.drawArrays(gl.TRIANGLES, 0, 3);
  const c = document.createElement("canvas"); c.width = canvas.width; c.height = canvas.height;
  const x = c.getContext("2d"), disc = $("record"), arm = $("arm");
  x.drawImage(canvas, 0, 0);
  const R = disc.offsetWidth / 2, cx = disc.offsetLeft + R, cy = disc.offsetTop + R;
  x.strokeStyle = "#fff2";
  for (let r = R * .34; r <= R; r += 7) { x.beginPath(); x.arc(cx, cy, r, 0, 7); x.stroke(); }
  x.save();
  x.translate(arm.offsetLeft + arm.offsetWidth / 2, arm.offsetTop);
  if (playing) x.rotate(25 * Math.PI / 180);
  x.fillStyle = "#ddd";
  x.fillRect(-2.5, 0, 5, arm.offsetHeight); x.fillRect(-9, arm.offsetHeight - 28, 18, 38);
  x.restore();
  const portrait = c.height > c.width, left = c.width * (portrait ? .06 : .56), width = c.width * (portrait ? .88 : .4);
  const size = Math.max(20, c.width / 40);
  x.fillStyle = "#fff"; x.shadowColor = "#000"; x.shadowBlur = 10;
  x.font = "14px system-ui"; x.fillText($("title").textContent, left, c.height * .72, width);
  x.font = "300 " + size + "px system-ui";
  let row = "", y = c.height * .72 + size * 1.6;
  for (const word of (lines[active]?.text || "").split(" ")) {
    if (row && x.measureText(row + word).width > width) { x.fillText(row, left, y); row = ""; y += size * 1.4; }
    row += word + " ";
  }
  x.fillText(row, left, y);
  c.toBlob(async blob => {
    const file = new File([blob], "now-playing.png", { type: "image/png" });
    if (navigator.canShare?.({ files: [file] })) {
      try { return await navigator.share({ files: [file] }); }
      catch (e) { if (e.name === "AbortError") return; }
    }
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob); link.download = file.name; link.click();
  });
};

// ----- Your own photo and words -----
function own(){
  manual = true; pos = 0; setOffset(0); setPlaying(true);
  $("back").hidden = !localStorage.getItem("token2");
  $("title").textContent = "Your record";
  show(timed($("own").value));
}
$("photo").onchange = e => { if (e.target.files[0]) { setPhoto(URL.createObjectURL(e.target.files[0])); own(); } };
$("own").onchange = own;

// ----- Back to Spotify, disconnect and presets -----
$("back").onclick = () => {
  manual = false; trackId = null; $("back").hidden = true;
  show([]); setPlaying(false); poll();
};
$("logout").onclick = () => {
  localStorage.removeItem("token2"); localStorage.removeItem("refresh");
  location.href = REDIRECT;
};
const presets = () => JSON.parse(localStorage.getItem("presets") || "{}");
function store(all){
  try { localStorage.setItem("presets", JSON.stringify(all)); }
  catch (e) { alert("Storage is full. Delete a preset and try again."); }
  $("presets").replaceChildren(...Object.keys(presets()).map(n => new Option(n)));
}
$("save").onclick = () => {
  const name = $("name").value.trim();
  if (!name) return $("name").focus();
  store({ ...presets(), [name]: { text: $("own").value, photo: picture?.toDataURL("image/jpeg", .8), ratio: aspect } });
};
$("load").onclick = () => {
  const p = presets()[$("presets").value];
  if (!p) return;
  $("own").value = p.text;
  if (p.photo) setPhoto(p.photo, p.ratio);
  own();
};
$("del").onclick = () => { const all = presets(); delete all[$("presets").value]; store(all); };
store(presets());

// Sliders show on activity, then fade after 3 seconds
let sleep;
function wake(){
  document.body.classList.add("awake");
  clearTimeout(sleep);
  sleep = setTimeout(() => { document.body.classList.remove("awake"); document.activeElement?.closest("#progress") && document.activeElement.blur(); }, 3000);
}
for (const type of ["pointermove", "pointerdown", "keydown", "input"]) addEventListener(type, wake);

wake();

// ----- Start -----
(async () => {
  const code = new URLSearchParams(location.search).get("code");
  try {
    if (code) {
      await getToken({ grant_type: "authorization_code", code, redirect_uri: REDIRECT,
        code_verifier: sessionStorage.getItem("verifier") });
      history.replaceState({}, "", REDIRECT);
    }
    if (localStorage.getItem("token2")) { $("login").hidden = true; poll(); }
    $("logout").hidden = !localStorage.getItem("token2");
  } catch (e) {
    $("title").textContent = "Login failed: " + e.message;
  }
})();
