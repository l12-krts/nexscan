import { useEffect, useRef, useState, type ComponentType } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { WebView as RNWebView } from 'react-native-webview';

import { registerTesseractHost, tesseractMessage, tesseractReady } from '@/lib/ocr';

// react-native-webview's class typings predate React 19.3's; use it as a plain component.
const WebView = RNWebView as unknown as ComponentType<any>;

/**
 * On-device Tesseract (WASM) for languages the platform recogniser lacks,
 * such as Greek. Mounted only when first needed. Language data downloads once
 * and is cached by the WebView.
 */
const html = `<!doctype html><html><head><meta charset="utf-8">
<script src="https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js"></script>
</head><body><script>
const workers = {};
function send(m){ window.ReactNativeWebView.postMessage(JSON.stringify(m)); }
async function getWorker(langs){
  const key = langs.join('+');
  if (!workers[key]) workers[key] = Tesseract.createWorker(langs, 1, { cacheMethod: 'write' });
  return workers[key];
}
async function handle(msg){
  try {
    const worker = await getWorker(msg.langs);
    const { data } = await worker.recognize(msg.image);
    const img = new Image();
    await new Promise(r => { img.onload = r; img.src = msg.image; });
    const W = img.naturalWidth || 1, H = img.naturalHeight || 1;
    const lines = (data.lines || []).filter(l => l.text && l.text.trim()).map(l => ({
      text: l.text.trim(), confidence: (l.confidence || 0) / 100,
      x: l.bbox.x0 / W, y: l.bbox.y0 / H, width: (l.bbox.x1 - l.bbox.x0) / W, height: (l.bbox.y1 - l.bbox.y0) / H
    }));
    send({ id: msg.id, result: { lines, engine: 'tesseract', languages: msg.langs, width: W, height: H } });
  } catch (e) { send({ id: msg.id, error: String(e && e.message || e) }); }
}
function onMsg(e){ try { handle(JSON.parse(e.data)); } catch(_){} }
document.addEventListener('message', onMsg); window.addEventListener('message', onMsg);
send({ type: 'ready' });
</script></body></html>`;

export function TesseractHost() {
  const [enabled, setEnabled] = useState(false);
  const ref = useRef<{ postMessage: (m: string) => void } | null>(null);
  const ready = useRef(false);

  useEffect(() => {
    const h = {
      enable: () => setEnabled(true),
      post: (m: object) => ref.current?.postMessage(JSON.stringify(m)),
      get ready() {
        return ready.current;
      },
    };
    return registerTesseractHost(h);
  }, []);

  if (!enabled || Platform.OS === 'web') return null;
  return (
    <View style={styles.hidden} pointerEvents="none">
      <WebView
        ref={ref}
        source={{ html, baseUrl: 'https://nexscan.app/' }}
        originWhitelist={['*']}
        javaScriptEnabled
        domStorageEnabled
        onMessage={(e: { nativeEvent: { data: string } }) => {
          const data = e.nativeEvent.data;
          if (data.includes('"type":"ready"')) {
            ready.current = true;
            tesseractReady();
            return;
          }
          tesseractMessage(data);
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  hidden: { position: 'absolute', width: 1, height: 1, opacity: 0, left: -10, top: -10 },
});
