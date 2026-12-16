// The in-page mute. Needed for WebKit (no mute flag); harmless defence in depth on Chromium and Firefox.
// `installSilentMute` runs INSIDE the page (Playwright serialises it), so it must stay self-contained: no imports, no closures.
//
// Active only when navigator.webdriver is true (a driven browser), unless `force` is set. A real user's browser is never touched.
//  - HTML5 audio: every media element is natively muted (volume 0), the page still reads and writes `muted` as usual.
//  - No Web Audio (Playwright WebKit on Windows): audio elements never load their real source; they get a silent WAV as the native
//    source, while `.src` still reads back the page's own URL. MEASURED: muting alone is not enough there (see README).
//  - Web Audio: every connection to the speakers (AudioDestinationNode) goes through one gain of 0 per context.
//    OfflineAudioContext is NOT routed (it renders to a buffer, never to a device), so offline renders keep their signal.
// Counters are exposed as window.__silentBrowser so a test can prove the hooks ran.
import { silentWavDataUrl } from './silent-wav.mjs';

/** @param {{ silentUrl: string, force?: boolean }} opts */
export function installSilentMute(opts) {
  const w = /** @type {any} */ (window);
  if (w.__silentBrowser) return;
  if (!navigator.webdriver && !opts.force) return;
  const c = { media: false, webAudio: false, silentMedia: false, mutedPlays: 0, sinkConnects: 0, silentSources: 0 };
  w.__silentBrowser = c;
  const silence = opts.silentUrl;

  if (typeof HTMLMediaElement !== 'undefined') {
    const proto = HTMLMediaElement.prototype;
    const mutedD = Object.getOwnPropertyDescriptor(proto, 'muted');
    const volD = Object.getOwnPropertyDescriptor(proto, 'volume');
    if (mutedD && mutedD.get && mutedD.set) {
      const nativeMuted = mutedD.set;
      const wanted = new WeakMap();
      Object.defineProperty(proto, 'muted', {
        configurable: true,
        enumerable: mutedD.enumerable,
        get() { return wanted.get(this) || false; },
        set(v) { wanted.set(this, !!v); nativeMuted.call(this, true); },
      });
      const play = proto.play;
      proto.play = function () {
        nativeMuted.call(this, true);
        if (volD && volD.set) volD.set.call(this, 0);
        c.mutedPlays++;
        return play.call(this);
      };
      c.media = true;
    }

    // Audio elements only: a <video> with a sound track cannot get a silent source without breaking the picture.
    const srcD = Object.getOwnPropertyDescriptor(proto, 'src');
    if (!w.AudioNode && srcD && srcD.get && srcD.set) {
      const nativeSrc = srcD.set;
      const nativeGet = srcD.get;
      const urls = new WeakMap();
      const isAudio = (el) => typeof HTMLAudioElement !== 'undefined' && el instanceof HTMLAudioElement;
      Object.defineProperty(proto, 'src', {
        configurable: true,
        enumerable: srcD.enumerable,
        get() { return urls.has(this) ? urls.get(this) : nativeGet.call(this); },
        set(v) {
          if (!isAudio(this)) { nativeSrc.call(this, v); return; }
          urls.set(this, String(v));
          c.silentSources++;
          nativeSrc.call(this, silence);
        },
      });
      // `new Audio(url)` and markup such as <audio src="..."> reach the native attribute without calling the JS setter.
      const swap = (el) => {
        if (!isAudio(el)) return;
        const cur = el.getAttribute('src');
        if (cur === null || cur === silence) return;
        urls.set(el, el.src);
        c.silentSources++;
        el.setAttribute('src', silence);
      };
      const NativeAudio = w.Audio;
      if (typeof NativeAudio === 'function') {
        const MutedAudio = function (url) {
          const a = document.createElement('audio');
          if (url !== undefined) a.src = url;
          return a;
        };
        MutedAudio.prototype = NativeAudio.prototype;
        w.Audio = MutedAudio;
      }
      const scan = () => document.querySelectorAll('audio[src]').forEach(swap);
      if (typeof MutationObserver !== 'undefined') {
        new MutationObserver(scan).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ['src'] });
      }
      document.addEventListener('DOMContentLoaded', scan);
      c.silentMedia = true;
    }
  }

  if (w.AudioNode && w.AudioDestinationNode) {
    const Dest = w.AudioDestinationNode;
    const proto = w.AudioNode.prototype;
    const connect = proto.connect;
    const disconnect = proto.disconnect;
    const sinks = new WeakMap();
    const sinkOf = (ctx, dest) => {
      let g = sinks.get(ctx);
      if (!g) {
        g = ctx.createGain();
        g.gain.value = 0;
        connect.call(g, dest);
        sinks.set(ctx, g);
      }
      return g;
    };
    // An OfflineAudioContext never reaches the speakers: its destination is left alone so offline renders keep their signal.
    const isOffline = (node) => typeof OfflineAudioContext !== 'undefined' && node.context instanceof OfflineAudioContext;
    proto.connect = function (dest, ...rest) {
      if (dest instanceof Dest && !isOffline(this)) {
        c.sinkConnects++;
        connect.call(this, sinkOf(this.context, dest), ...rest);
        return dest;
      }
      return connect.call(this, dest, ...rest);
    };
    proto.disconnect = function (dest, ...rest) {
      if (dest instanceof Dest && !isOffline(this)) return disconnect.call(this, sinkOf(this.context, dest), ...rest);
      return dest === undefined ? disconnect.call(this) : disconnect.call(this, dest, ...rest);
    };
    c.webAudio = true;
  }
}

/** Arguments for page.addInitScript / context.addInitScript: `ctx.addInitScript(...initScriptArgs())`. */
export function initScriptArgs(options = {}) {
  return [installSilentMute, { silentUrl: silentWavDataUrl(), force: !!options.force }];
}
