require('dotenv').config();
const express = require('express'), multer = require('multer'), crypto = require('crypto'),
  fs = require('fs'), path = require('path');
const E = process.env;
const SITE = (E.SITE_URL || 'http://localhost:3000').replace(/\/$/, '');
const PD = `https://app.paydunya.com/${E.PAYDUNYA_MODE === 'live' ? '' : 'sandbox-'}api/v1/checkout-invoice`;
const PDH = { 'Content-Type': 'application/json', 'PAYDUNYA-MASTER-KEY': E.PAYDUNYA_MASTER_KEY,
  'PAYDUNYA-PRIVATE-KEY': E.PAYDUNYA_PRIVATE_KEY, 'PAYDUNYA-TOKEN': E.PAYDUNYA_TOKEN };
const DATA = E.DATA_DIR || path.join(__dirname, 'data'), FILES = path.join(DATA, 'fichiers');
fs.mkdirSync(FILES, { recursive: true });
const DBF = path.join(DATA, 'db.json');
const load = () => fs.existsSync(DBF) ? JSON.parse(fs.readFileSync(DBF)) : { formations: [], orders: [] };
const save = d => fs.writeFileSync(DBF, JSON.stringify(d, null, 1));
const rid = () => crypto.randomBytes(8).toString('hex');
const upload = multer({ storage: multer.diskStorage({ destination: FILES,
  filename: (r, f, cb) => cb(null, rid() + path.extname(f.originalname)) }), limits: { fileSize: 500 * 1024 * 1024 } });

const app = express();
app.use(express.json());
app.use(express.urlencoded({ extended: true })); // IPN PayDunya : data[...]
app.use(express.static(path.join(__dirname, 'public')));

// ---- Admin (mot de passe unique) ----
const sessions = new Set();
const admin = (req, res, next) => sessions.has(req.get('x-admin')) ? next() : res.status(401).json({ erreur: 'Non autorisé' });
app.post('/api/admin/login', (req, res) => {
  const ok = E.ADMIN_PASSWORD && req.body.mdp && req.body.mdp.length === E.ADMIN_PASSWORD.length &&
    crypto.timingSafeEqual(Buffer.from(req.body.mdp), Buffer.from(E.ADMIN_PASSWORD));
  if (!ok) return res.status(401).json({ erreur: 'Mot de passe incorrect' });
  const t = rid() + rid(); sessions.add(t); res.json({ token: t });
});
app.get('/api/admin/donnees', admin, (q, res) => res.json(load()));
app.post('/api/admin/formations', admin, (req, res) => {
  const { titre, description = '', prix } = req.body, d = load();
  if (!titre || !(Number(prix) >= 100)) return res.status(400).json({ erreur: 'Titre et prix (min. 100 FCFA) requis' });
  d.formations.push({ id: rid(), titre, description, prix: Math.round(Number(prix)), fichiers: [] });
  save(d); res.json({ ok: true });
});
app.delete('/api/admin/formations/:id', admin, (req, res) => {
  const d = load(), f = d.formations.find(x => x.id === req.params.id);
  if (f) f.fichiers.forEach(x => fs.rmSync(path.join(FILES, x.stocke), { force: true }));
  d.formations = d.formations.filter(x => x.id !== req.params.id); save(d); res.json({ ok: true });
});
app.post('/api/admin/formations/:id/fichiers', admin, upload.array('fichiers', 20), (req, res) => {
  const d = load(), f = d.formations.find(x => x.id === req.params.id);
  if (!f) return res.status(404).json({ erreur: 'Formation introuvable' });
  req.files.forEach(x => f.fichiers.push({ id: rid(), stocke: x.filename,
    nom: Buffer.from(x.originalname, 'latin1').toString('utf8') }));
  save(d); res.json({ ok: true });
});
app.delete('/api/admin/formations/:id/fichiers/:fid', admin, (req, res) => {
  const d = load(), f = d.formations.find(x => x.id === req.params.id), x = f && f.fichiers.find(y => y.id === req.params.fid);
  if (x) { fs.rmSync(path.join(FILES, x.stocke), { force: true }); f.fichiers = f.fichiers.filter(y => y !== x); save(d); }
  res.json({ ok: true });
});


// ---- Synchro depuis l'appli bureau (identifiants fournis par l'appli) ----
const okId = x => /^[a-f0-9]{16}$/.test(x);
app.put('/api/admin/formations/:id', admin, (req, res) => {
  const { titre, description = '', prix } = req.body, d = load();
  if (!okId(req.params.id) || !titre || !(Number(prix) >= 100)) return res.status(400).json({ erreur: 'Titre et prix requis' });
  let f = d.formations.find(x => x.id === req.params.id);
  if (!f) { f = { id: req.params.id, fichiers: [] }; d.formations.push(f); }
  Object.assign(f, { titre, description, prix: Math.round(Number(prix)) }); save(d); res.json({ ok: true });
});
app.put('/api/admin/formations/:id/fichier/:fid', admin, upload.single('fichier'), (req, res) => {
  const d = load(), f = d.formations.find(x => x.id === req.params.id);
  if (!f || !okId(req.params.fid) || !req.file) return res.status(400).json({ erreur: 'Envoi invalide' });
  f.fichiers = f.fichiers.filter(x => { if (x.id === req.params.fid) fs.rmSync(path.join(FILES, x.stocke), { force: true }); return x.id !== req.params.fid; });
  f.fichiers.push({ id: req.params.fid, stocke: req.file.filename, nom: req.body.nom || req.file.originalname });
  save(d); res.json({ ok: true });
});

// ---- Public : catalogue ----
app.get('/api/formations', (q, res) => res.json(load().formations.map(f =>
  ({ id: f.id, titre: f.titre, description: f.description, prix: f.prix, nb: f.fichiers.length }))));

// ---- Paiement PayDunya ----
app.post('/api/commande', async (req, res) => {
  try {
    const { formationId, nom, contact } = req.body, d = load();
    const f = d.formations.find(x => x.id === formationId);
    if (!f || !nom || !contact) return res.status(400).json({ erreur: 'Formation, nom et contact requis' });
    const o = { code: crypto.randomBytes(12).toString('hex'), formationId: f.id, titre: f.titre,
      prix: f.prix, nom, contact, statut: 'en_attente', date: new Date().toISOString() };
    const r = await fetch(PD + '/create', { method: 'POST', headers: PDH, body: JSON.stringify({
      invoice: { total_amount: f.prix, description: `Formation : ${f.titre}` },
      store: { name: E.STORE_NAME || 'Formation' },
      custom_data: { code: o.code },
      actions: { callback_url: SITE + '/api/paydunya/ipn', return_url: `${SITE}/acces.html?code=${o.code}`,
        cancel_url: SITE + '/' } }) });
    const j = await r.json();
    if (j.response_code !== '00') { console.error('PayDunya:', j); return res.status(502).json({ erreur: 'Paiement indisponible, réessayez.' }); }
    o.invoice = j.token; d.orders.push(o); save(d);
    res.json({ url: j.response_text, code: o.code });
  } catch (e) { console.error(e); res.status(500).json({ erreur: 'Erreur serveur' }); }
});
// On ne fait jamais confiance au message reçu : on demande à PayDunya si la facture est payée.
async function verifier(o) {
  if (o.statut === 'paye' || !o.invoice) return;
  const r = await fetch(`${PD}/confirm/${o.invoice}`, { headers: PDH }), j = await r.json();
  if (j.status === 'completed') { const d = load(); const x = d.orders.find(y => y.code === o.code);
    x.statut = 'paye'; x.payeLe = new Date().toISOString(); save(d); o.statut = 'paye'; }
}
app.post('/api/paydunya/ipn', async (req, res) => {
  try { const tok = req.body && req.body.data && req.body.data.invoice && req.body.data.invoice.token;
    const o = load().orders.find(x => x.invoice === tok); if (o) await verifier(o); } catch (e) { console.error(e); }
  res.sendStatus(200);
});

// ---- Accès client (code secret) ----
const getOrder = code => load().orders.find(x => x.code === code);
app.get('/api/acces/:code', async (req, res) => {
  const o = getOrder(req.params.code); if (!o) return res.status(404).json({ erreur: 'Code inconnu' });
  try { await verifier(o); } catch (e) { console.error(e); }
  const out = { statut: o.statut, titre: o.titre, fichiers: [] };
  if (o.statut === 'paye') { const f = load().formations.find(x => x.id === o.formationId);
    out.fichiers = f ? f.fichiers.map(x => ({ id: x.id, nom: x.nom })) : []; }
  res.json(out);
});
app.get('/api/acces/:code/fichier/:fid', (req, res) => {
  const o = getOrder(req.params.code); if (!o || o.statut !== 'paye') return res.sendStatus(403);
  const f = load().formations.find(x => x.id === o.formationId), x = f && f.fichiers.find(y => y.id === req.params.fid);
  if (!x) return res.sendStatus(404);
  const p = path.join(FILES, x.stocke);
  req.query.dl ? res.download(p, x.nom) : res.sendFile(p);
});

app.listen(E.PORT || 3000, () => console.log('Serveur prêt sur le port ' + (E.PORT || 3000)));
