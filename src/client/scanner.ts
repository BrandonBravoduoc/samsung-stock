/* Lectura de códigos de barras: cámara del celular o lector físico USB/Bluetooth. */
import { esc } from '../shared/lib';
import { $, $opt, cleanErr, mHead, modal, toast } from './ui';

// Tipos mínimos de APIs del navegador que TypeScript aún no trae por defecto.
interface DetectedBarcode { rawValue: string }
interface BarcodeDetectorLike { detect(source: HTMLVideoElement): Promise<DetectedBarcode[]> }
interface Html5QrcodeLike {
  start(camera: { facingMode: string }, cfg: { fps: number; qrbox: { width: number; height: number } },
    ok: (text: string) => void, err: () => void): Promise<void>;
  stop(): Promise<void>;
}
declare global {
  interface Window {
    BarcodeDetector?: new (opts: { formats: string[] }) => BarcodeDetectorLike;
    Html5Qrcode?: new (id: string, opts: { verbose: boolean }) => Html5QrcodeLike;
  }
}

/**
 * Lector físico: funciona como teclado. Una ráfaga de teclas muy rápidas que termina en Enter,
 * escrita fuera de un campo de texto, se interpreta como un código escaneado.
 */
export function listenHardwareScanner(enabled: () => boolean, onCode: (code: string) => void): void {
  let buf = '', last = 0;
  document.addEventListener('keydown', (e) => {
    if (!enabled() || e.ctrlKey || e.metaKey || e.altKey) return;
    const tag = document.activeElement?.tagName ?? '';
    if (/INPUT|TEXTAREA|SELECT/.test(tag) || $opt('dialog[open]')) return;
    const now = Date.now();
    if (now - last > 80) buf = '';
    last = now;
    if (e.key === 'Enter') {
      if (buf.length >= 6) { e.preventDefault(); onCode(buf); }
      buf = '';
    } else if (e.key.length === 1) buf += e.key;
  });
}

function loadHtml5Qrcode(): Promise<void> {
  return new Promise((res, rej) => {
    if (window.Html5Qrcode) return res();
    const s = document.createElement('script');
    s.src = 'https://cdn.jsdelivr.net/npm/html5-qrcode@2.3.8/html5-qrcode.min.js';
    s.onload = () => res();
    s.onerror = () => rej(new Error('No se pudo cargar el lector de cámara.'));
    document.head.appendChild(s);
  });
}

/** Cámara: usa el detector nativo de Chrome (Android) o, si no existe, la librería html5-qrcode. */
export async function cameraScan(onCode: (code: string) => void): Promise<void> {
  if (!navigator.mediaDevices?.getUserMedia) {
    toast('Este navegador no permite usar la cámara (se requiere HTTPS).', 'err');
    return;
  }
  let stream: MediaStream | null = null, stop = false, html5: Html5QrcodeLike | null = null;
  const m = modal(`${mHead('Escanear código de barras')}<div class="mb stack"><video class="cam" id="cv" playsinline muted></video><div id="cmsg" class="muted small">Apunta la cámara al código de barras del televisor.</div></div><div class="mf"><button class="btn" data-close>Cerrar</button></div>`, {
    onClose: () => {
      stop = true;
      stream?.getTracks().forEach((t) => t.stop());
      if (html5) html5.stop().catch(() => undefined);
    },
  });
  const done = (code: string): void => { if (stop) return; stop = true; m.close(); onCode(code); };
  try {
    if (window.BarcodeDetector) {
      const det = new window.BarcodeDetector({ formats: ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'itf'] });
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
      const v = $<HTMLVideoElement>('#cv', m.d);
      v.srcObject = stream;
      await v.play();
      const loop = async (): Promise<void> => {
        if (stop) return;
        try {
          const r = await det.detect(v);
          if (r[0]) { done(r[0].rawValue); return; }
        } catch { /* cuadro sin código */ }
        setTimeout(() => void loop(), 150);
      };
      void loop();
    } else {
      await loadHtml5Qrcode();
      const holder = document.createElement('div');
      holder.id = 'h5q';
      $('#cv', m.d).replaceWith(holder);
      const Ctor = window.Html5Qrcode;
      if (!Ctor) throw new Error('No se pudo cargar el lector de cámara.');
      html5 = new Ctor('h5q', { verbose: false });
      await html5.start({ facingMode: 'environment' }, { fps: 10, qrbox: { width: 280, height: 140 } }, (txt) => done(txt), () => undefined);
    }
  } catch (e) {
    const el = $opt('#cmsg', m.d);
    const name = String((e as Error)?.name ?? '') + String((e as Error)?.message ?? '');
    if (el) el.innerHTML = `<div class="errbox">${esc(/Permission|NotAllowed/i.test(name) ? 'Permiso de cámara denegado. Habilítalo en los ajustes del navegador.' : cleanErr(e))}</div>`;
  }
}
