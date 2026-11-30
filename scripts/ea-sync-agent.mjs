#!/usr/bin/env node
/**
 * Ascend CF — agente local de sincronização EA FC.
 *
 * Roda no computador de um membro da diretoria (conexão residencial), consulta
 * os endpoints PÚBLICOS do Pro Clubs e envia as partidas para a plataforma.
 * Não usa login nem senha da EA. Requer Node.js 18+ e nenhuma dependência.
 *
 * Uso:
 *   node ea-sync-agent.mjs --search "Ascend CF"       # descobrir o clubId
 *   node ea-sync-agent.mjs --once                     # uma sincronização
 *   node ea-sync-agent.mjs --every 15                 # a cada 15 minutos
 *
 * Variáveis de ambiente:
 *   APP_URL         ex.: https://ascend.example.com
 *   EA_SYNC_TOKEN   o mesmo valor configurado no servidor
 *   EA_FC_CLUB_ID   id numérico do clube (opcional: sem ele, o agente pergunta à plataforma)
 *   EA_FC_PLATFORM  common-gen5 (padrão) ou common-gen4
 *
 * Também é usado pelo GitHub Actions (.github/workflows/ea-sync.yml), porque a EA bloqueia
 * consultas vindas da hospedagem do app.
 */
const BASE = "https://proclubs.ea.com/api/fc";
const TYPES = ["leagueMatch", "playoffMatch", "friendlyMatch"];
let platform = process.env.EA_FC_PLATFORM || "common-gen5";
const args = process.argv.slice(2);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...m) => console.log(new Date().toLocaleString("pt-BR"), "|", ...m);

async function eaGet(path, params) {
  const url = `${BASE}/${path}?${new URLSearchParams({ platform, ...params })}`;
  const res = await fetch(url, { headers: { Accept: "application/json", "User-Agent": "AscendFC-Platform/1.0 (club stats sync)" }, signal: AbortSignal.timeout(15000) });
  if (res.status === 403) throw new Error("A EA recusou a consulta (403). Tente mais tarde; não insista em sequência.");
  if (!res.ok) throw new Error(`EA respondeu HTTP ${res.status}`);
  return res.json();
}

async function search(name) {
  const data = await eaGet("allTimeLeaderboard/search", { clubName: name });
  const list = Array.isArray(data) ? data : [];
  if (!list.length) return log("Nenhum clube encontrado com esse nome.");
  for (const c of list) log(`clubId=${c.clubId ?? c.clubInfo?.clubId ?? "?"}  nome=${c.clubName ?? c.clubInfo?.name ?? "?"}`);
}

async function clubConfig(APP_URL, token) {
  if (process.env.EA_FC_CLUB_ID) return { eaClubId: process.env.EA_FC_CLUB_ID, platform };
  const res = await fetch(new URL("/api/integrations/ea-fc/config", APP_URL), { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error(`Não foi possível ler a configuração do clube (HTTP ${res.status}).`);
  const { clubs } = await res.json();
  if (!clubs?.length) throw new Error("Nenhum clube com integração EA configurada na plataforma.");
  return { eaClubId: clubs[0].eaClubId, platform: clubs[0].platform || platform };
}

async function syncOnce() {
  const APP_URL = (process.env.APP_URL || "").trim().replace(/\/$/, "");
  const EA_SYNC_TOKEN = (process.env.EA_SYNC_TOKEN || "").trim();
  if (!APP_URL || !EA_SYNC_TOKEN) throw new Error("Defina APP_URL e EA_SYNC_TOKEN.");
  const cfg = await clubConfig(APP_URL, EA_SYNC_TOKEN);
  const EA_FC_CLUB_ID = cfg.eaClubId;
  platform = cfg.platform;
  const batches = [];
  for (const matchType of TYPES) {
    batches.push({ matchType, payload: await eaGet("clubs/matches", { clubIds: EA_FC_CLUB_ID, matchType, maxResultCount: "10" }) });
    await sleep(2000); // be gentle with EA
  }
  const members = await eaGet("members/stats", { clubId: EA_FC_CLUB_ID }).catch(() => undefined); // overall sync
  const res = await fetch(new URL("/api/integrations/ea-fc/ingest", APP_URL), {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${EA_SYNC_TOKEN}` },
    body: JSON.stringify({ eaClubId: EA_FC_CLUB_ID, batches, members }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Plataforma respondeu HTTP ${res.status}: ${JSON.stringify(body)}`);
  log(`OK — status=${body.status} encontradas=${body.found} novas=${body.created} existentes=${body.skipped} overall atualizados=${body.overallChanges ?? 0}`);
  if (body.unmatchedPlayers?.length) log("Sem vínculo no elenco:", body.unmatchedPlayers.map((u) => u.eaName).join(", "));
}

const si = args.indexOf("--search");
if (si >= 0) {
  await search(args[si + 1] ?? "Ascend");
} else if (args.includes("--every")) {
  const minutes = Math.max(15, Number(args[args.indexOf("--every") + 1]) || 15);
  log(`Sincronizando a cada ${minutes} min. Ctrl+C para parar.`);
  for (;;) {
    try { await syncOnce(); } catch (e) { log("ERRO:", e.message); }
    await sleep(minutes * 60_000);
  }
} else {
  await syncOnce().catch((e) => { log("ERRO:", e.message); process.exitCode = 1; });
}
