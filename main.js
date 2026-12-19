/* Plugin per Obsidian. Ritira dalla casella:
   - le idee cifrate scritte nella chat -> "Brain dump/2026-12-17.md", una nota al giorno;
   - i problemi e le idee sull'app -> "Idee per l'app/Da sistemare.md": spuntati quando sono risolti, riscritti se cambiano, tolti se eliminati.
   Non manda mai niente fuori: legge, decifra qui e, solo dopo aver salvato la nota, toglie l'idea dalla casella.
   Indirizzo e codice restano su questo dispositivo (saveLocalStorage), non nei file del vault. */
const {Plugin, PluginSettingTab, Setting, Notice, requestUrl, normalizePath} = require("obsidian");
const BRAIN = "Brain dump", APP = "Idee per l'app/Da sistemare.md", K_APP = "casella-idee-app", K_CONF = "casella-idee-conf", K_VISTI = "casella-idee-visti";
const MESI = ["gennaio", "febbraio", "marzo", "aprile", "maggio", "giugno", "luglio", "agosto", "settembre", "ottobre", "novembre", "dicembre"];

const inByte = t => Uint8Array.from(atob(t.replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0));
async function apriChiave(t){ const b = inByte(t.trim()); if(b.length !== 32) throw new Error("codice"); return crypto.subtle.importKey("raw", b, "AES-GCM", false, ["decrypt"]); }
async function decifra(chiave, testo){ const u = inByte(testo); return JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({name:"AES-GCM", iv:u.subarray(0, 12)}, chiave, u.subarray(12)))); }
function indirizzo(testo){
  try{ const u = new URL(String(testo).trim()), s = u.pathname.split("/")[1] || ""; return (u.protocol === "https:" || u.hostname === "localhost") && /^[\w-]{32,}$/.test(s) ? u.origin + "/" + s : ""; }catch(e){ return ""; }
}
const giornoOk = g => /^\d{4}-\d\d-\d\d$/.test(g), giornoBreve = g => { if(!giornoOk(g)) return ""; const [, me, d] = g.split("-").map(Number); return d + " " + MESI[me - 1]; };
const etichetta = s => { const t = String(s || "").trim().toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-+|-+$/g, ""); return t && !/^\d+$/.test(t) ? " #" + t : ""; };
const riga = t => String(t).replace(/\s+/g, " ").trim(), inFondo = (nota, t) => { const p = nota.replace(/\s+$/, ""); return (p ? p + "\n" : "") + t + "\n"; };
const aggiungi = (nota, gruppo) => inFondo(nota, gruppo.idee.map(i => "- " + riga(i.testo) + etichetta(i.sezione)).join("\n"));
// segnalazioni: una casella a testa, riconosciuta dal codice in fondo alla riga (^app-…). Risolta = spunta, eliminata = tolta, rev = riscritta
const voce = (p, x) => "- [" + (x ? "x" : " ") + "] " + riga(p.titolo) + " · " + [p.genere === "idea" ? "idea" : "problema", giornoBreve(p.giorno)].filter(Boolean).join(", ") + " ^" + p.numero + String(p.descrizione || "").split("\n").filter(x => x.trim()).map(x => "\n    - " + riga(x)).join("");
// riga che finisce con fine + righe indentate sotto: f(riga vecchia) dà il testo nuovo (null = via). Riga non trovata = nota invariata
function blocco(t, fine, f){
  const l = t.split("\n"), i = l.findIndex(x => x.endsWith(fine)); if(i < 0) return null; let j = i + 1; while(j < l.length && /^[ \t]/.test(l[j])) j++;
  const n = f(l[i]); return [...l.slice(0, i), ...(n == null ? [] : [n]), ...l.slice(j)].join("\n");
}
function segna(nota, problemi, visti){
  let t = nota, nuove = 0, tolte = 0; const fatti = new Set(visti);
  for(const p of problemi){
    const fine = " ^" + p.numero, ok = p.stato === "risolto", via = p.stato === "eliminato", rev = Number(p.rev) || 0, kr = p.numero + ":r" + rev;
    if(!fatti.has(p.numero)){   // mai scritta: se è già eliminata non compare proprio
      if(via) fatti.add(p.numero + ":via"); else if(!t.includes(fine)){ t = inFondo(t, voce(p, ok)); nuove++; }
      fatti.add(p.numero); if(rev) fatti.add(kr);
    }
    if(rev && !via && !fatti.has(kr)){ t = blocco(t, fine, l => voce(p, ok || /^- \[[xX]\]/.test(l))) ?? t; fatti.add(kr); }
    if(ok && !fatti.has(p.numero + ":ok")){ t = t.split("\n").map(l => l.endsWith(fine) ? l.replace("- [ ]", "- [x]") : l).join("\n"); fatti.add(p.numero + ":ok"); }
    if(via && !fatti.has(p.numero + ":via")){ const n = blocco(t, fine, () => null); if(n != null){ t = n; tolte++; } fatti.add(p.numero + ":via"); }
  }
  return {nota:t, visti:[...fatti].slice(-1500), nuove, tolte};
}
// c'è qualcosa da fare sulla nota? (stesse chiavi di segna)
const novita = (pr, visti) => pr.some(p => { const rev = Number(p.rev) || 0; return !visti.has(p.numero) || (p.stato === "risolto" && !visti.has(p.numero + ":ok")) || (p.stato === "eliminato" && !visti.has(p.numero + ":via")) || (rev > 0 && p.stato !== "eliminato" && !visti.has(p.numero + ":r" + rev)); });

module.exports = class CasellaIdee extends Plugin {
  async onload(){
    this.addSettingTab(new Pagina(this.app, this));
    this.addRibbonIcon("inbox", "Ritira le idee", () => this.ritira(true));
    this.addCommand({id:"ritira", name:"Ritira le idee", callback:() => this.ritira(true)});
    this.app.workspace.onLayoutReady(() => this.ritira(false));
    this.registerDomEvent(document, "visibilitychange", () => { if(!document.hidden) this.ritira(false); });
    this.registerInterval(window.setInterval(() => { if(!document.hidden) this.ritira(false); }, 120000));
  }
  conf(){ return this.app.loadLocalStorage(K_CONF) || {indirizzo:"", codice:""}; }
  async chiedi(url, method = "GET"){
    let r; try{ r = await requestUrl({url, method, throw:false}); }catch(e){ throw new Error("rete"); }
    if(r.status === 404) throw new Error("indirizzo"); if(r.status >= 400) throw new Error("casella"); return r.json;
  }
  // parla = l'ha chiesto l'utente: risponde sempre. Altrimenti dice qualcosa solo se arrivano idee o se il codice è sbagliato
  async ritira(parla){
    if(this.inCorso) return; this.inCorso = true; let nuove = 0, segnalate = 0, tolte = 0;
    const errori = {rete:"Casella: sei senza rete, riprovo dopo.", indirizzo:"Casella: l'indirizzo non è giusto.", casella:"Casella: non risponde, riprovo dopo.", codice:"Casella: il codice non è giusto."};
    try{
      const c = this.conf(); if(!c.indirizzo || !c.codice){ if(parla) new Notice("Casella: mancano indirizzo e codice. Mettili nelle impostazioni del plugin."); return; }
      const chiave = await apriChiave(c.codice).catch(() => { throw new Error("codice"); }), coda = (await this.chiedi(c.indirizzo + "/idee")).idee || []; let chiuse = 0;
      for(const m of coda){
        const visti = this.app.loadLocalStorage(K_VISTI) || [];
        if(!visti.includes(m.numero)){
          let g; try{ g = await decifra(chiave, m.dati); if(!g || g.numero !== m.numero || !Array.isArray(g.idee)) throw 0; }catch(e){ chiuse++; continue; }   // resta nella casella
          await this.nota(BRAIN + "/" + (giornoOk(g.giorno) ? g.giorno : "Senza data") + ".md", t => aggiungi(t, g)); this.app.saveLocalStorage(K_VISTI, [...visti, m.numero].slice(-200)); nuove += g.idee.length;   // numero già scritto: se si interrompe qui, non si ripete
        }
        await this.chiedi(c.indirizzo + "/idee/" + encodeURIComponent(m.numero), "DELETE");
      }
      if(nuove) new Notice((nuove === 1 ? "1 idea nuova" : nuove + " idee nuove") + " in Brain dump");
      const pr = (await this.chiedi(c.indirizzo + "/problemi")).problemi || [], gia = this.app.loadLocalStorage(K_APP) || [], visti = new Set(gia);
      if(novita(pr, visti)){
        let dopo = gia;
        await this.nota(APP, t => { const s = segna(t, pr, gia); dopo = s.visti; segnalate = s.nuove; tolte = s.tolte; return s.nota; }); this.app.saveLocalStorage(K_APP, dopo);
        if(segnalate) new Notice((segnalate === 1 ? "1 segnalazione" : segnalate + " segnalazioni") + " in Idee per l'app");
        if(tolte) new Notice((tolte === 1 ? "1 segnalazione tolta" : tolte + " segnalazioni tolte") + " da Idee per l'app");
      }
      if(chiuse) throw new Error("codice"); if(parla && !nuove && !segnalate && !tolte) new Notice("Casella: collegata, nessuna idea nuova.");
    }catch(e){ if(parla || e.message === "codice") new Notice(errori[e.message] || "Casella: non riesco a salvare la nota."); }
    finally{ this.inCorso = false; }
  }
  async nota(dove, cambia){
    const p = normalizePath(dove), cartella = p.slice(0, p.lastIndexOf("/")), V = this.app.vault, f = V.getFileByPath(p);
    if(f) return V.process(f, cambia); if(!V.getFolderByPath(cartella)) await V.createFolder(cartella); await V.create(p, cambia(""));
  }
};
class Pagina extends PluginSettingTab {
  constructor(app, plugin){ super(app, plugin); this.plugin = plugin; }
  display(){
    const c = {...this.plugin.conf()}, E = this.containerEl; E.empty();
    const campo = (nome, testo, k) => new Setting(E).setName(nome).setDesc(testo).addText(t => { t.inputEl.type = "password"; t.inputEl.autocomplete = "off"; t.setPlaceholder("Incolla qui").setValue(c[k]).onChange(v => { c[k] = v.trim(); }); });
    campo("Indirizzo della casella", "Lo stesso che hai usato per il connettore di Claude.", "indirizzo");
    campo("Codice", "Nella dashboard: Impostazioni, Assistente AI, Copia il codice per la chat.", "codice");
    new Setting(E).setDesc("Restano solo su questo dispositivo.").addButton(b => b.setButtonText("Collega e prova").setCta().onClick(async () => {
      const i = indirizzo(c.indirizzo); if(!i) return void new Notice("Casella: l'indirizzo non è giusto.");
      try{ await apriChiave(c.codice); }catch(e){ return void new Notice("Casella: codice incompleto, incollalo di nuovo."); }
      this.app.saveLocalStorage(K_CONF, {indirizzo:i, codice:c.codice}); await this.plugin.ritira(true);
    }));
  }
}
module.exports.prove = {aggiungi, segna, novita, indirizzo, etichetta};
