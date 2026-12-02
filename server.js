// Servidor do Reino do Chat: entrega o jogo e repassa a live do TikTok para ele.
// Usa a biblioteca NÃO oficial tiktok-live-connector. Pode parar de funcionar se o TikTok mudar algo.
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const dir = path.dirname(fileURLToPath(import.meta.url));
const PORT = process.env.PORT || 3000;
const USER = (process.env.TIKTOK_USER || '').replace(/^@/, '').trim();
const MOCK = process.env.MOCK === '1'; // MOCK=1 gera uma live falsa para testar a ligação
const clients = new Set();
let status = 'aguardando';

const send = (o) => { const d = 'data: ' + JSON.stringify(o) + '\n\n'; for (const r of clients) r.write(d); };
const setStatus = (s) => { status = s; send({ t: 'status', s }); console.log('status:', s); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const nm = (d) => String(d?.user?.nickname || d?.user?.uniqueId || '?').slice(0, 16);

const server = http.createServer(async (req, res) => {
  const url = req.url || '/';
  if (url.startsWith('/events')) {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    res.write('retry: 3000\n\n');
    res.write('data: ' + JSON.stringify({ t: 'status', s: status }) + '\n\n');
    clients.add(res);
    req.on('close', () => clients.delete(res));
    return;
  }
  if (url === '/healthz') { res.writeHead(200); res.end('ok'); return; }
  if (url === '/' || url.startsWith('/?') || url === '/index.html') {
    try {
      const html = await readFile(path.join(dir, 'index.html'));
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(html);
    } catch {
      res.writeHead(500); res.end('index.html não encontrado');
    }
    return;
  }
  res.writeHead(404); res.end('Não encontrado');
});
setInterval(() => { for (const r of clients) r.write(':\n\n'); }, 20000); // mantém a conexão viva
server.listen(PORT, () => console.log('Servidor na porta', PORT, MOCK ? '(modo teste)' : USER ? 'usuário @' + USER : 'FALTA a variável TIKTOK_USER'));

async function mock() {
  setStatus('conectado');
  let i = 0;
  const gifts = [['Rosa', 1, 1], ['Rosa', 10, 10], ['Dedo coração', 1, 5], ['Rosquinha', 1, 30], ['Mãos de coração', 1, 100]];
  setInterval(() => {
    i++;
    send({ t: 'chat', u: 'viewer' + (i % 15), c: String(1 + (i % 4)) });
    if (i % 5 === 0) send({ t: 'like', u: 'viewer' + (i % 15), n: 12 });
    if (i % 17 === 0) { const [g, n, c] = gifts[(i / 17) % gifts.length | 0]; send({ t: 'gift', u: 'viewer' + (i % 15), g, n, coins: c * n }); }
  }, 500);
}

async function live() {
  const { TikTokLiveConnection, WebcastEvent, SignConfig } = await import('tiktok-live-connector');
  if (process.env.SIGN_API_KEY) SignConfig.apiKey = process.env.SIGN_API_KEY;
  for (;;) {
    const c = new TikTokLiveConnection(USER);
    let closed;
    const off = new Promise((r) => { closed = r; });
    c.on('disconnected', () => closed());
    c.on('error', (e) => console.log('erro:', e?.info || e?.exception?.message || e));
    c.on(WebcastEvent.CHAT, (d) => send({ t: 'chat', u: nm(d), c: String(d.comment || '').slice(0, 100) }));
    c.on(WebcastEvent.LIKE, (d) => send({ t: 'like', u: nm(d), n: d.likeCount || 1 }));
    c.on(WebcastEvent.GIFT, (d) => {
      if (d.giftDetails?.giftType === 1 && !d.repeatEnd) return; // combo ainda em andamento: espera o final
      const n = d.repeatCount || 1, g = d.giftDetails?.giftName || '';
      const coins = (d.giftDetails?.diamondCount || 1) * n; // valor aproximado, usado só para presentes fora da tabela
      console.log('presente:', JSON.stringify(g), 'x' + n, 'de', nm(d));
      send({ t: 'gift', u: nm(d), g, n, coins });
    });
    try {
      await c.connect();
      setStatus('conectado');
      await off;
      setStatus('desconectado');
    } catch (e) {
      setStatus('offline');
      console.log('não conectou:', e?.message || e);
    }
    await sleep(20000); // espera antes de tentar de novo, para o TikTok não limitar
  }
}

if (MOCK) mock();
else if (USER) live().catch((e) => console.log('falha:', e));
else console.log('Defina TIKTOK_USER com o seu @ do TikTok (sem o @).');
