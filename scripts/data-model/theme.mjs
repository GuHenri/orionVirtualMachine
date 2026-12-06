/**
 * Identidade visual da central Docs/data-model/ (v2). Cores com significado fixo, iguais nos diagramas, nas legendas e
 * nos cartões: azul = API externa, roxo = processamento, verde = nossa tabela, cinza tracejado = não gravado,
 * laranja = sigilo/alerta. Fonte Inter servida de assets/fonts (funciona offline).
 */
export const T = {
  bg: "#f6f7fb",
  surface: "#ffffff",
  ink: "#0f172a",
  text: "#1e293b",
  muted: "#475569",
  subtle: "#64748b",
  wire: "#64748b",
  border: "#e2e8f0",
  brand: "#4338ca",
  source: { c: "#1d4ed8", bg: "#eff6ff", bd: "#93c5fd", tag: "API EXTERNA" },
  step: { c: "#6d28d9", bg: "#f5f3ff", bd: "#c4b5fd", tag: "PROCESSAMENTO" },
  store: { c: "#047857", bg: "#ecfdf5", bd: "#6ee7b7", tag: "NOSSA TABELA" },
  discard: { c: "#475569", bg: "#f8fafc", bd: "#94a3b8", tag: "NÃO GRAVA", dash: "5,4" },
  alert: { c: "#c2410c", bg: "#fff7ed", bd: "#fdba74" },
  domain: { c: "#4338ca", bg: "#eef2ff", bd: "#a5b4fc", tag: "DOMÍNIO" },
  /** Ciclo de vida: estado final (cinza sólido; tracejado continua sendo "não grava"/"nunca usado"). */
  final: { c: "#334155", bg: "#f1f5f9", bd: "#94a3b8", tag: "ESTADO FINAL" },
  /** Quem vê cada coluna: ciano = usuário do escritório, fúcsia = só o revisor da plataforma, cinza = nunca sai da API. */
  vis: { user: "#0e7490", reviewer: "#a21caf", never: "#94a3b8" },
};

/** Fundo de todos os diagramas (um tom acima do branco do cartão). */
export const CANVAS = "#fbfcfe";

export const UI = "Inter, 'Segoe UI', system-ui, sans-serif";
export const CODE = "ui-monospace, 'Cascadia Mono', Consolas, monospace";

/** Cor do status de uma fonte externa (cartões e selos). */
export const STATUS_KIND = { "PRODUÇÃO": "store", "LABORATÓRIO": "step", "NÃO IMPLEMENTADA": "discard", "SAÍDA": "alert" };

const kindVars = ["source", "step", "store", "discard", "alert", "domain", "final"]
  .map((k) => `--${k}:${T[k].c};--${k}-bg:${T[k].bg};--${k}-bd:${T[k].bd}`)
  .join(";");

export const CSS_V2 = (up) => `
@font-face{font-family:Inter;font-style:normal;font-display:swap;font-weight:100 900;src:url(${up}assets/fonts/inter-latin-wght-normal.woff2) format('woff2');unicode-range:U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD}
@font-face{font-family:Inter;font-style:normal;font-display:swap;font-weight:100 900;src:url(${up}assets/fonts/inter-latin-ext-wght-normal.woff2) format('woff2');unicode-range:U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF}
*,*::before,*::after{box-sizing:border-box;margin:0;padding:0}
:root{--bg:${T.bg};--surface:${T.surface};--ink:${T.ink};--text:${T.text};--muted:${T.muted};--subtle:${T.subtle};--border:${T.border};--brand:${T.brand};${kindVars};
--vis-user:${T.vis.user};--vis-reviewer:${T.vis.reviewer};--vis-never:${T.vis.never};
--ui:${UI};--code:${CODE};--radius:12px;--shadow:0 1px 2px rgba(15,23,42,.06),0 4px 16px rgba(15,23,42,.05)}
html{scroll-behavior:smooth;scroll-padding-top:72px}
body{font-family:var(--ui);background:var(--bg);color:var(--text);font-size:16px;line-height:1.6;-webkit-font-smoothing:antialiased}
a{color:var(--brand)}
code{font-family:var(--code);font-size:.85em;background:#eef2ff;color:#3730a3;padding:.05em .35em;border-radius:4px}
.wrap{max-width:1360px;margin:0 auto;padding:0 24px}

.topbar{position:sticky;top:0;z-index:20;background:#0f172a;color:#e2e8f0;border-bottom:1px solid #1e293b}
.topbar .wrap{display:flex;align-items:center;gap:24px;min-height:56px;flex-wrap:wrap}
.brand{display:flex;align-items:center;gap:10px;color:#fff;text-decoration:none;font-weight:700;letter-spacing:-.01em;white-space:nowrap}
.brand .logo{width:28px;height:28px;border-radius:8px;background:linear-gradient(135deg,#6366f1,#22c55e);display:grid;place-items:center;font-size:14px;color:#fff}
.brand small{font-weight:500;color:#94a3b8;font-size:.9rem}
.tabs{display:flex;align-items:center;gap:4px;flex-wrap:wrap}
.tabs>a,.menu>button{color:#cbd5e1;text-decoration:none;font-size:.9rem;font-weight:500;padding:6px 12px;border-radius:8px;cursor:pointer;list-style:none;white-space:nowrap}
.menu>button{background:none;border:0;font-family:inherit;line-height:inherit}
.tabs>a:hover,.menu>button:hover,.menu:focus-within>button{background:#1e293b;color:#fff}
.tabs>a[aria-current]{background:#4338ca;color:#fff}
.menu{position:relative}
.menu>button::after{content:" ▾";font-size:.8em}
.menu-list{position:absolute;top:calc(100% + 6px);left:0;background:#fff;border:1px solid var(--border);border-radius:10px;box-shadow:var(--shadow);padding:6px;min-width:240px;display:none}.menu:hover .menu-list,.menu:focus-within .menu-list{display:grid}.menu::after{content:"";position:absolute;left:0;right:0;top:100%;height:8px}
.menu-list a{color:var(--text);text-decoration:none;padding:8px 10px;border-radius:6px;font-size:.9rem}
.menu-list a:hover{background:#eef2ff;color:var(--brand)}

.hero{background:linear-gradient(135deg,#1e1b4b 0%,#312e81 55%,#1e3a8a 100%);color:#fff;padding:40px 0 32px}
.eyebrow{font-size:.78rem;font-weight:600;letter-spacing:.12em;text-transform:uppercase;color:#a5b4fc;margin-bottom:8px}
.hero h1{font-size:clamp(1.9rem,2.5vw + 1rem,2.75rem);font-weight:800;letter-spacing:-.025em;line-height:1.1;margin-bottom:12px}
.hero .lead{color:#e0e7ff;font-size:1.08rem;max-width:72ch}
.hero .lead a{color:#fff}
.hero .lead code{background:rgba(255,255,255,.14);color:#fff}
.jump{display:flex;flex-wrap:wrap;gap:8px;margin-top:20px}
.jump a{color:#fff;text-decoration:none;font-size:.88rem;font-weight:500;padding:6px 14px;border-radius:999px;background:rgba(255,255,255,.12);border:1px solid rgba(255,255,255,.2)}
.jump a:hover{background:rgba(255,255,255,.22)}

main{padding:32px 0 48px}
.section{margin-top:40px}
.section-head{display:flex;align-items:center;gap:12px;flex-wrap:wrap;margin-bottom:6px}
.section-head h2{font-size:1.6rem;font-weight:750;letter-spacing:-.02em;color:var(--ink)}
.section-intro{color:var(--muted);max-width:80ch;margin-bottom:20px}

.legend-bar{display:flex;flex-wrap:wrap;gap:10px 20px;align-items:center;background:var(--surface);border:1px solid var(--border);border-radius:var(--radius);padding:14px 18px;box-shadow:var(--shadow)}
.legend-bar b{font-size:.78rem;letter-spacing:.1em;text-transform:uppercase;color:var(--subtle);margin-right:4px}
.lg{display:inline-flex;align-items:center;gap:8px;font-size:.9rem;color:var(--text)}
.sw{width:22px;height:16px;border-radius:5px;border:1.5px solid;display:inline-block}
.sw.dash{border-style:dashed}
.ln{width:26px;border-top:2px solid var(--subtle);display:inline-block}
.ln.dash{border-top-style:dashed}
.dot{width:20px;height:20px;border-radius:50%;background:var(--ink);color:#fff;font-size:.72rem;font-weight:700;display:inline-grid;place-items:center}
.strike{text-decoration:line-through;color:var(--alert);font-family:var(--code);font-size:.85rem}
.faded{opacity:.5;font-family:var(--code);font-size:.85rem}

.pill{display:inline-flex;align-items:center;gap:6px;font-size:.75rem;font-weight:600;letter-spacing:.04em;padding:3px 10px;border-radius:999px;background:var(--k-bg);color:var(--k);border:1px solid var(--k-bd);white-space:nowrap}
.pill.kind-dash{border-style:dashed}

.sources{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:16px}
.src{background:var(--surface);border:1px solid var(--border);border-top:4px solid var(--k);border-radius:var(--radius);padding:18px;box-shadow:var(--shadow);display:flex;flex-direction:column;gap:10px}
.src h3{font-size:1.15rem;font-weight:700;color:var(--ink);display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap}
.src p{font-size:.92rem;color:var(--muted)}
.src .host{font-family:var(--code);font-size:.78rem;color:var(--subtle);margin-top:auto}
.src .used{display:flex;flex-wrap:wrap;gap:6px}
.src .used a{font-size:.78rem;text-decoration:none;color:var(--brand);background:#eef2ff;padding:2px 8px;border-radius:6px}

.flow{background:var(--surface);border:1px solid var(--border);border-radius:16px;box-shadow:var(--shadow);padding:22px;margin-top:20px}
.flow-head{display:flex;align-items:center;gap:12px;flex-wrap:wrap;margin-bottom:4px}
.flow-head h3{font-size:1.3rem;font-weight:700;color:var(--ink);letter-spacing:-.01em}
.flow-trigger{color:var(--muted);font-size:.95rem;margin-bottom:18px}
.flow-body{display:grid;grid-template-columns:minmax(0,1.9fr) minmax(330px,1fr);gap:28px;align-items:stretch}
.flow-body>.diagram-container{display:flex;align-items:center;justify-content:center;padding:8px}
.flow-body>.diagram-container svg{width:100%;height:auto}
@media (max-width:1100px){.flow-body{grid-template-columns:1fr}}
.diagram-container{overflow-x:auto;border-radius:12px;background:#fbfcfe;border:1px solid var(--border)}
svg{display:block;margin:0 auto}
.flow .node{transition:opacity .15s}
.flow.hov .node:not(.hl){opacity:.28}
ol.steps{list-style:none;display:flex;flex-direction:column;justify-content:center;gap:2px}
ol.steps li{display:grid;grid-template-columns:28px 1fr;gap:12px;align-items:start;padding:6px 8px;border-radius:10px;border:1px solid transparent;transition:background .15s,border-color .15s;cursor:default}
ol.steps li.hl{background:var(--k-bg);border-color:var(--k-bd)}
ol.steps .n{width:28px;height:28px;border-radius:50%;background:var(--k);color:#fff;font-weight:700;display:grid;place-items:center;font-size:.88rem}
ol.steps .who{font-weight:700;color:var(--k);margin-right:6px}
ol.steps p{font-size:.92rem;color:var(--text);line-height:1.45}

.api-card{background:var(--surface);border:1px solid var(--border);border-radius:16px;box-shadow:var(--shadow);padding:22px;margin-top:20px}
.api-card h3{font-size:1.2rem;font-weight:700;color:var(--ink);display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:14px}
.api-card h3 .arrow{color:var(--subtle);font-weight:500}
.api-card h3 a{font-size:.85rem;font-weight:500;margin-left:auto;text-decoration:none}
details{margin-top:14px}
summary{cursor:pointer;color:var(--brand);font-weight:600;font-size:.9rem;padding:6px 0}
.table-wrap{overflow-x:auto;margin-top:8px}
table{width:100%;border-collapse:collapse;font-size:.88rem}
th,td{text-align:left;vertical-align:top;padding:10px 12px;border-bottom:1px solid var(--border)}
th{font-size:.75rem;letter-spacing:.06em;text-transform:uppercase;color:var(--subtle);font-weight:650;background:#f8fafc}
.num{display:inline-grid;place-items:center;width:24px;height:24px;border-radius:50%;background:var(--k,var(--ink));color:#fff;font-size:.75rem;font-weight:700}
.panel{background:var(--surface);border:1px solid var(--border);border-radius:16px;box-shadow:var(--shadow);padding:18px;margin-top:16px}
.panel>.diagram-container{border:0}
.panel>.table-wrap{margin:-18px;margin-top:-18px}
.panel table th:first-child,.panel table td:first-child{padding-left:18px}
.caption{color:var(--muted);font-size:.92rem;margin-top:12px;max-width:95ch}
.tag{display:inline-flex;align-items:center;font-size:.74rem;font-weight:650;padding:2px 9px;border-radius:999px;white-space:nowrap;background:#f1f5f9;color:#334155;border:1px solid #cbd5e1}
.tag.inf{background:var(--alert-bg);color:var(--alert);border:1px dashed var(--alert-bd)}
.stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:16px}
.stat{background:var(--surface);border:1px solid var(--border);border-left:4px solid var(--k,var(--brand));border-radius:var(--radius);padding:14px 18px;box-shadow:var(--shadow)}
.stat b{display:block;font-size:2rem;font-weight:800;color:var(--ink);letter-spacing:-.02em;line-height:1.15}
.stat span{color:var(--muted);font-size:.92rem}
.cards{display:grid;grid-template-columns:repeat(auto-fill,minmax(290px,1fr));gap:16px}
.card{display:flex;flex-direction:column;gap:8px;background:var(--surface);border:1px solid var(--border);border-top:4px solid var(--k,var(--brand));border-radius:var(--radius);padding:18px;box-shadow:var(--shadow);text-decoration:none;color:inherit;transition:transform .15s,box-shadow .15s}
a.card:hover{transform:translateY(-2px);box-shadow:0 8px 24px rgba(15,23,42,.1)}
.card h3{font-size:1.1rem;font-weight:700;color:var(--ink)}
.card p{color:var(--muted);font-size:.93rem}
.card .chips{display:flex;flex-wrap:wrap;gap:6px;margin-top:auto;padding-top:4px}
.card .chips code{font-size:.74rem}
.card .go{margin-top:auto;font-weight:600;color:var(--brand);font-size:.9rem}
.cards-5{grid-template-columns:repeat(auto-fill,minmax(230px,1fr))}
.nowrap{white-space:nowrap}
.vm{display:inline-block;width:11px;height:11px;border-radius:50%;flex:none;position:relative;vertical-align:middle}
.vm.user{background:var(--vis-user)}
.vm.masked{background:#fff;box-shadow:inset 0 0 0 2px var(--vis-user)}
.vm.reviewer{background:var(--vis-reviewer)}
.vm.never{background:#fff;box-shadow:inset 0 0 0 2px var(--vis-never)}
.vm.never::after{content:"";position:absolute;left:-1px;right:-1px;top:50%;border-top:2px solid var(--vis-never);transform:rotate(-45deg)}
.vis-chips{display:flex;flex-wrap:wrap;gap:6px}
.vis-chip{display:inline-flex;align-items:center;gap:6px;font-size:.8rem;white-space:nowrap;cursor:help;border-bottom:1px dotted var(--border)}
details.ev{margin-top:12px}
details.ev ul{margin-top:6px}
ul.notes{display:grid;gap:8px;padding-left:1.2rem;color:var(--text);max-width:95ch}
.note{margin-top:32px;padding:16px 18px;border-radius:var(--radius);background:#eef2ff;color:#3730a3;font-size:.95rem}
footer{border-top:1px solid var(--border);padding:20px 0 32px;color:var(--subtle);font-size:.82rem}
@media (max-width:640px){.wrap{padding:0 16px}.hero{padding:28px 0 24px}.flow,.api-card{padding:14px}.tabs>a,.menu>button{padding:6px 8px}}
@media print{.topbar{position:static}.diagram-container{overflow:visible}}
`;

/** Atributo style com as variáveis de cor de um tipo (source, step, store, discard, alert). */
export const kindStyle = (k) => `style="--k:var(--${k});--k-bg:var(--${k}-bg);--k-bd:var(--${k}-bd)"`;

/** Realce passo ↔ nó: passar o mouse num passo destaca o nó do diagrama, e vice-versa. */
export const FLOW_SCRIPT = `
document.querySelectorAll('.flow').forEach(function (flow) {
  function mark(step, on) {
    flow.classList.toggle('hov', on);
    flow.querySelectorAll('[data-step="' + step + '"]').forEach(function (el) { el.classList.toggle('hl', on); });
  }
  flow.querySelectorAll('[data-step]').forEach(function (el) {
    el.addEventListener('mouseenter', function () { mark(el.dataset.step, true); });
    el.addEventListener('mouseleave', function () { mark(el.dataset.step, false); });
  });
});

`;
