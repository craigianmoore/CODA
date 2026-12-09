"use client";

import { useState, useEffect, useRef, useMemo, Fragment } from "react";
import { Users, BookOpen, ClipboardList, FileText, Plus, ChevronLeft, ChevronRight, Check, X, Calendar, Award, TrendingUp, ArrowRight, Loader2, ListChecks, Pencil, Upload, AlertCircle, PenLine, Search, Trash2, Settings, Clock, Smartphone, Tablet, Laptop, Lock, LogOut, Mic, ShieldAlert } from "lucide-react";
import Papa from "papaparse";
import QRCode from "qrcode";
import * as mammoth from "mammoth";
// All data goes through the server (/api/data) using the httpOnly sign-in cookie.
// The browser has no direct database access any more.
let ON_UNAUTH = null;
async function dataApi(body) {
  const res = await fetch("/api/data", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  if (res.status === 401 && ON_UNAUTH) ON_UNAUTH();
  const j = await res.json().catch(() => ({}));
  if (!res.ok) { const e = new Error(j.error || "Request failed."); e.status = res.status; throw e; }
  return j;
}
import FifaMentoringTab from "./FifaMentoringTab";

// Turns one PDF page's text items ({str,x,y,w,h}) into text that follows the
// page's visual layout. Items sharing a baseline form a line; wide gaps inside
// a line split it into cells. A row of short headings with aligned content
// beneath it (STRENGTHS | PERFORMANCE GAP | GOALS/PLAN) is read column by
// column so each heading keeps its own content; "Label: value" rows are read
// straight across, so labels stay beside their values.
function pdfItemsToText(items) {
  const its = items.filter(i => i.str && i.str.trim());
  if (!its.length) return "";
  const hs = its.map(i => i.h || 10).sort((x, y) => x - y);
  const medH = hs[Math.floor(hs.length / 2)] || 10;
  const gap = Math.max(9, medH * 1.2);
  its.sort((p, q) => (q.y - p.y) || (p.x - q.x));
  const rows = [];
  its.forEach(it => {
    const last = rows[rows.length - 1];
    if (last && Math.abs(last.y - it.y) <= Math.max(2.5, medH * 0.35)) last.items.push(it);
    else rows.push({ y: it.y, items: [it] });
  });
  const lineItems = [];
  const lines = rows.map(r => {
    r.items.sort((p, q) => p.x - q.x);
    lineItems.push(r.items);
    const cells = [];
    r.items.forEach(it => {
      const c = cells[cells.length - 1];
      if (c && it.x - c.x1 <= gap) { c.text += (it.x - c.x1 > 1 ? " " : "") + it.str.trim(); c.x1 = it.x + (it.w || 0); }
      else cells.push({ x0: it.x, x1: it.x + (it.w || 0), text: it.str.trim() });
    });
    return cells;
  });
  const BUL = /^[-•●–—*]/;
  const isCaps = t => /[A-Z]/.test(t) && t === t.toUpperCase();
  const shortWords = (t, n) => t.split(/\s+/).length <= n;
  const isHeaderRow = cells => cells.length >= 2
    && cells.every(c => !/:\s*$/.test(c.text) && !BUL.test(c.text) && shortWords(c.text, 5));
  const out = [];
  const TOL = 8;
  let i = 0;
  while (i < lines.length) {
    const cells = lines[i];
    if (!isHeaderRow(cells)) { out.push(cells.map(c => c.text).join(" ")); i++; continue; }
    const cols = cells.map(c => c.x0);
    const colOf = c => { let k = -1; cols.forEach((x, idx) => { if (x - TOL <= c.x0) k = idx; }); return k; };
    const spans = (c, k) => k < cols.length - 1 && c.x1 > cols[k + 1] + TOL;
    const body = cols.map(() => []);
    let j = i + 1;
    let sawBullet = false;
    while (j < lines.length) {
      const L = lines[j];
      // Assign each text run to a column by its position, so neighbouring
      // columns that sit close together are still kept apart.
      const runs = lineItems[j].map(it => ({ x0: it.x, x1: it.x + (it.w || 0), text: it.str.trim() })).filter(r => r.text);
      const ks = runs.map(colOf);
      if (ks.some((k, idx) => k < 0 || spans(runs[idx], k))) break;
      if (L.length === 1 && isCaps(L[0].text) && !BUL.test(L[0].text) && shortWords(L[0].text, 6) && sawBullet) break;
      if (isHeaderRow(L) && L.length >= 2 && L.every(c => isCaps(c.text)) && sawBullet) break;
      const perCol = cols.map(() => []);
      runs.forEach((r, idx) => perCol[ks[idx]].push(r.text));
      perCol.forEach((arr, k) => { if (arr.length) { const t = arr.join(" "); body[k].push(t); if (BUL.test(t)) sawBullet = true; } });
      j++;
    }
    cells.forEach((c, k) => {
      out.push(c.text);
      const merged = [];
      const bulleted = body[k].some(t => BUL.test(t));
      body[k].forEach(t => {
        if (merged.length && (bulleted ? !BUL.test(t) : /^[a-z]/.test(t))) merged[merged.length - 1] += " " + t;
        else merged.push(t);
      });
      merged.forEach(t => out.push(t));
    });
    i = j;
  }
  return out.join("\n");
}

// Extracts plain text from an uploaded PDF (IDP uploads). Dynamically
// imported so pdfjs-dist doesn't bloat the initial bundle, matching how
// html2pdf.js is loaded elsewhere. Uses a CDN-hosted worker matching the
// installed version — bundling the worker file locally is fragile under
// Next.js/Turbopack, a CDN URL is the reliable option.
async function extractPdfText(arrayBuffer) {
  const pdfjs = await import("pdfjs-dist");
  pdfjs.GlobalWorkerOptions.workerSrc = `https://cdnjs.cloudflare.com/ajax/libs/pdf.js/${pdfjs.version}/pdf.worker.min.mjs`;
  const doc = await pdfjs.getDocument({ data: arrayBuffer }).promise;
  const pageTexts = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const content = await page.getTextContent();
    const items = content.items
      .filter(item => typeof item.str === "string")
      .map(item => ({ str: item.str, x: item.transform[4], y: item.transform[5], w: item.width, h: item.height }));
    pageTexts.push(pdfItemsToText(items));
  }
  return pageTexts.join("\n\n").trim();
}

// --- IDP document clean-up -------------------------------------------------
// People often attach the blank FA assessment rubric (with the coach's own
// notes added at the end) as their IDP. The rubric is boilerplate, so it is
// dropped and only the coach's own notes are kept. A block (a PDF page, or a
// paragraph / table of a Word file) counts as rubric when it carries the
// rubric's "Not Yet Competent" and "Highly Competent" level headings together,
// or an "Assessment Rubric" title.
function isAssessmentRubricText(t) {
  const s = t || "";
  return /assessment\s+rubric/i.test(s) || (/not\s+yet\s+competent/i.test(s) && /highly\s+competent/i.test(s));
}

// Rubric and the coach's own notes often land in the same block (e.g. on one
// PDF page), so a rubric block is trimmed rather than dropped: the notes are
// found either by the coach's name appearing after the rubric's last level
// heading, or by the first "Heading – text" chunk after it. If neither is
// found, a long tail after the rubric is kept as-is so notes never vanish.
function trimRubricBlock(block, coachName) {
  if (!isAssessmentRubricText(block)) return block;
  let lastLevel = -1;
  const re = /highly\s+competent/gi;
  let m;
  while ((m = re.exec(block))) lastLevel = m.index + m[0].length;
  if (lastLevel < 0) lastLevel = 0;
  const tail = block.slice(lastLevel);
  const name = (coachName || "").trim();
  if (name) {
    const nameRe = new RegExp(name.split(/\s+/).map(w => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("\\s+"), "i");
    const nm = tail.match(nameRe);
    if (nm) return tail.slice(nm.index).trim();
  }
  const parts = tail.split(/(\s*[•●]\s*|\n)/);
  let pos = 0;
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    if (!/^\s*[•●\n]\s*$/.test(part) && /^[^–—:\n]{2,70}?\s+[–—]\s+\S/.test(part.trim())) {
      return tail.slice(pos).trim();
    }
    pos += part.length;
  }
  return tail.trim().length > 700 ? tail.trim() : "";
}

function stripAssessmentRubric(text, coachName) {
  const blocks = (text || "").split(/\n{2,}/);
  return blocks.map(b => trimRubricBlock(b, coachName)).filter(Boolean).join("\n\n").trim();
}

// Word files: read the document as HTML so whole rubric tables can be dropped,
// then flatten what's left back to plain lines.
async function extractDocxText(arrayBuffer, coachName) {
  const html = (await mammoth.convertToHtml({ arrayBuffer }))?.value || "";
  const doc = new DOMParser().parseFromString(html, "text/html");
  doc.querySelectorAll("table").forEach(t => { if (isAssessmentRubricText(t.textContent)) t.remove(); });
  const lines = [];
  doc.body.querySelectorAll("p,h1,h2,h3,h4,h5,h6,li").forEach(el => {
    const t = (el.textContent || "").trim();
    if (t) lines.push(t);
  });
  return stripAssessmentRubric(lines.join("\n\n"), coachName);
}

// Splits uploaded-document notes into chunks and picks out a short leading
// heading ("Session Design / Organisation – ...") so it can be shown bold and
// underlined. Chunks are separated by bullets or line breaks.
function splitIdpNotes(text, coachName) {
  const cleaned = stripAssessmentRubric(text, coachName);
  const lines = cleaned.split(/\s*[•●]\s*|\n+/).map(c => c.trim()).filter(Boolean);
  const sections = [];
  let cur = null;
  lines.forEach(line => {
    const m = line.match(/^([^–—:\n]{2,70}?)\s+([–—])\s+([\s\S]+)$/) || line.match(/^([^–—:\n]{2,70}?)(:)\s+([\s\S]+)$/);
    if (m) {
      const h = m[1].trim();
      if (h.split(/\s+/).length <= 8 && !/[.!?]$/.test(h) && (h.match(/,/g) || []).length < 2) {
        cur = { heading: h, sep: m[2], rest: m[3].trim(), body: [] };
        sections.push(cur);
        return;
      }
    }
    const bare = line.replace(/:$/, "").trim();
    const isHeadingLine = bare.split(/\s+/).length <= 6 && !/^[-–—*]/.test(bare) && !/[.!?,;]$/.test(bare)
      && ((/[A-Z]/.test(bare) && bare === bare.toUpperCase()) || /:$/.test(line));
    if (isHeadingLine) {
      cur = { heading: bare, sep: "", rest: "", body: [] };
      sections.push(cur);
      return;
    }
    if (cur) cur.body.push(line);
    else sections.push({ heading: "", sep: "", rest: line, body: [] });
  });
  return sections;
}

function IdpNotes({ text, limit, coachName }) {
  let t = stripAssessmentRubric(text, coachName);
  if (limit && t.length > limit) t = t.slice(0, limit) + "…";
  const sections = splitIdpNotes(t);
  return (
    <>
      {sections.map((c, i) => (
        <span key={i} className="block mt-1">
          {c.heading
            ? <><strong className="underline">{c.heading}</strong>{c.rest ? (c.sep === ":" ? ": " : ` ${c.sep || "–"} `) + c.rest : ""}</>
            : c.rest}
          {c.body.map((b, k) => <span key={k} className="block">{b}</span>)}
        </span>
      ))}
    </>
  );
}

function idpNotesHtml(text, esc, coachName) {
  return splitIdpNotes(text, coachName).map(c =>
    `<div style="font-size:12px; margin:4px 0; color:#475569;">${c.heading ? `<strong style="text-decoration:underline;">${esc(c.heading)}</strong>${c.rest ? (c.sep === ":" ? ": " : ` ${c.sep || "–"} `) + esc(c.rest) : ""}` : esc(c.rest)}${c.body.map(b => `<div>${esc(b)}</div>`).join("")}</div>`
  ).join("");
}

const ASSESSMENT_AREAS = [
  {
    key: "objective",
    label: "Objective",
    desc: "Clarity, appropriateness and communication of the session objective",
    descriptors: {
      0: "Objectives are vague or not communicated effectively.",
      1: "Objectives are identified but lack clarity and communication is inconsistent or only partially effective.",
      2: "Objectives are clear and achievable, and communicated effectively.",
      3: "Objectives are clear and concise, have specific detail, are measurable and communicated effectively to all players.",
    },
  },
  {
    key: "content",
    label: "Content",
    desc: "Relevance · Realism · Repetition · Rewards · Reflection — quality, relevance and progression of the session content",
    descriptors: {
      0: "Content is irrelevant, or is vague to linking with objective, failing to address one or more of the five R's (Relevance, Realism, Repetition, Rewards, Reflection).",
      1: "Content shows some relevance to the objective but lacks consistency or clarity. Some of the five R's are addressed, but application is incomplete. Limited connection to technical actions/principles of play, with minimal or unclear visual cues.",
      2: "Content is relevant and aligns with the objective and clearly addresses all five R's. Content aligns with the technical actions/principles of play with detail on the specific visual cues linked to player actions and habits.",
      3: "Content is highly relevant, meets the objective, covering all five R's extremely well. Detailed insights of the Technical Actions/Principles of Play, with exceptional detail on the specific visual cues linked to player actions and habits.",
    },
  },
  {
    key: "organisation",
    label: "Organisation",
    desc: "Set-up, organisation and use of space, time, and resources",
    descriptors: {
      0: "Session is poorly organised and lacks structure and flow.",
      1: "Session shows some structure but lacks consistency in organisation and flow. Transitions are occasionally unclear or slow, and player grouping only partially supports the learning experience.",
      2: "Organisation is adequate; session is structured with clear and smooth transitions. Players are adequately grouped to ensure their learning experience.",
      3: "Organisation is exemplary; session is well-structured, with clear, logical progression, smooth transitions and players are grouped to enhance their learning, directly linked to the game.",
    },
  },
  {
    key: "presenting",
    label: "Presenting",
    desc: "Explain · Engage · Exit — how the coach presents and delivers activities",
    descriptors: {
      0: "Presentation is unclear or ineffective with no demonstration or representation of the 3E's (Engage, Explain and Exit), hindering understanding and engagement.",
      1: "Presentation shows some clarity but is inconsistent in delivery. Limited or inconsistent use of the 3E's, and few methods are used to support player understanding.",
      2: "Presentation is clear and effective, various methods are used to aid the players' understanding. The 3E's (Engage, Explain and Exit) are clearly utilised in delivering advanced concepts.",
      3: "Presentation is highly effective, engaging, and adaptable. Multiple methods are used seamlessly to enhance understanding. The 3E's are embedded purposefully, with precise timing and delivery that maximises player engagement and learning.",
    },
  },
  {
    key: "coaching",
    label: "Coaching",
    desc: "Enter · Enhance/Educate · Ensure — how the coach coaches within activities",
    descriptors: {
      0: "Coaching methods are ineffective, or do not identify the correct time to enter. Coach has an inability to enhance the shape of both teams or the realism within the practice, or educate throughout the session.",
      1: "Coaching methods show some effectiveness but are inconsistent or not always aligned to the session objective. Timing of interventions is irregular or not always appropriate. Limited ability to enhance learning through shape/realism management within the practice, with inconsistent links between visual cues and player actions.",
      2: "Coaching methods are effective, consistent, and aligned with the session objective. Clear identification of when to enter, and shows an ability to enhance the shape/realism within the practice and educate throughout the session, with some specific coaching points and visual cues to player actions given to the players.",
      3: "Coaching methods are highly effective, efficient, content is consistent, language used is clear. Coach identifies an ability to enhance the shape and realism quickly and effectively. Coach is able to enter the practice consistently in the moment and provide a high level of detail in coaching points backed up with clear cues for the players. Coach consistently ensures that learning is taking place through high levels of observation and reinforcement on the run.",
    },
  },
  {
    key: "motivationalClimate",
    label: "Motivational Climate",
    desc: "The environment, culture and motivational climate created for learners",
    descriptors: {
      0: "Environment is poorly managed, with issues in safety, inclusivity, or motivation.",
      1: "Environment is inconsistently managed. Some engagement or inclusive practices are evident, but safety, motivation, or control may be inconsistent. Limited use of strategies to maintain or enhance learning conditions.",
      2: "Environment is managed adequately, with good engagement and inclusive practices but may lack advanced motivational strategies.",
      3: "Environment is expertly managed, ensuring optimal engagement and motivation, creating an ideal setting for advanced development and self-directed learners.",
    },
  },
];

const MAX_SCORE_PER_AREA = 3;
const MAX_TOTAL_SCORE = ASSESSMENT_AREAS.length * MAX_SCORE_PER_AREA;

const SCORE_LEVELS = [
  { value: 0, label: "Not Evident", color: "bg-red-100 text-red-700 border-red-300" },
  { value: 1, label: "Developing", color: "bg-orange-100 text-orange-700 border-orange-300" },
  { value: 2, label: "Proficient", color: "bg-yellow-100 text-yellow-800 border-yellow-300" },
  { value: 3, label: "Expertise", color: "bg-green-100 text-green-700 border-green-300" },
];

const DIPLOMA_THRESHOLDS = { "c diploma": 9, "b diploma": 12, "a diploma": 16 };
const HIGHLY_COMPETENT_THRESHOLD = 16;
const POTENTIAL_PATHWAY_OPTIONS = ["Analyst", "High Performance Coach", "S&C Coach", "CET (Coach Education Tutor)"];

function diplomaThresholdFor(name) {
  if (!name) return null;
  const key = name.trim().toLowerCase();
  if (DIPLOMA_THRESHOLDS[key] !== undefined) return DIPLOMA_THRESHOLDS[key];
  for (const k of Object.keys(DIPLOMA_THRESHOLDS)) {
    if (key.includes(k)) return DIPLOMA_THRESHOLDS[k];
  }
  return null;
}

const COURSE_TITLE_OPTIONS = [
  "Foundation of Football (FoF)",
  "Foundation of Futsal (FoFu)",
  "Foundation of Goalkeeping (FoGK)",
  "AFC/FA C Diploma",
  "AFC/FA B Diploma",
  "AFC/FA A Diploma",
  "AFC/FA Pro Diploma",
  "Workshop",
];

const COURSE_LEVEL_GROUP_ORDER = ["Pro Diploma", "A Diploma", "B Diploma", "C Diploma", "Foundation Courses", "Workshops", "MiniRoos", "Other"];

function courseLevelGroup(title) {
  const t = (title || "").toLowerCase();
  if (t.includes("pro diploma")) return "Pro Diploma";
  if (/\ba diploma\b/.test(t)) return "A Diploma";
  if (/\bb diploma\b/.test(t)) return "B Diploma";
  if (/\bc diploma\b/.test(t)) return "C Diploma";
  if (t.includes("foundation of")) return "Foundation Courses";
  if (t.includes("workshop")) return "Workshops";
  if (t.includes("miniroos")) return "MiniRoos";
  return "Other";
}

const PROVIDER_OPTIONS = ["AFC/FA", "FA", "FIFA"];
const LEVEL_OPTIONS = ["Foundation", "Developing", "Performance", "Elite"];

const AGE_GROUP_OPTIONS = [
  "MiniRoos (up to U11)",
  "Junior (U12-U13)",
  "Youth (U14-U20)",
  "Senior (U21 & above)",
  "Mixed age",
];

const FORMAL_CONTEXT_OPTIONS = ["Players", "Coaches"];

const C_DIP_SESSION_TOPICS = ["Dribbling", "Finishing", "Passing", "Receiving", "Delay (1st Defender)", "Cover (2nd Defender)"];

function orderedCDipTopics(preferred) {
  if (!preferred) return C_DIP_SESSION_TOPICS;
  const match = C_DIP_SESSION_TOPICS.find(t => t.toLowerCase() === preferred.trim().toLowerCase());
  if (!match) return C_DIP_SESSION_TOPICS;
  return [match, ...C_DIP_SESSION_TOPICS.filter(t => t !== match)];
}

const COACHING_ACTIVITY_OPTIONS = ["1", "2", "3", "4"];
const COACHING_ACTIVITY_OBJECTIVES = {
  "Dribbling": {
    "1": "Improve my players ability to keep the ball central when dribbling",
    "2": "Improve my players ability to dribble into space and create attacking overloads in a 2v2 situation",
    "3": "Improve my players ability to dribble the ball quickly when they have time and space",
    "4": "Improve my players ability to dribble in various 1v1 situations",
  },
  "Finishing": {
    "1": "Improve my players ability to finish with power",
    "2": "Improve my players ability to finish first time",
    "3": "Improve my players ability to finish with placement",
    "4": "Improve my players ability to finish using smart positioning and different techniques",
  },
  "Passing": {
    "1": "Improve my players ability to pass the ball into feet and into space",
    "2": "Improve my players ability to pass forwards quickly",
    "3": "Improve my players ability to play long driven passes",
    "4": "Improve my players ability to maintain possession and score",
  },
  "Receiving": {
    "1": "Improve my players ability to receive the ball away from pressure and maintain possession",
    "2": "Improve my players ability to receive out of tackling range and maintain possession",
    "3": "Improve my players ability to receive the ball and face forwards",
    "4": "Improve my players ability to receive the ball and face forwards",
  },
  "Delay (1st Defender)": {
    "1": "Improve my players ability to delay when the attacker is running towards them",
    "2": "Improve my players ability to defend in a 1v1 situation to prevent the ball carrier playing forwards",
    "3": "Improve my players ability to defend in a 1v1 situation to delay the ball carrier playing forwards or to intercept the ball",
    "4": "Improve my players ability to delay the ball carrier and force them away from goal",
  },
  "Cover (2nd Defender)": {
    "1": "Improve my players ability to provide cover and intercept forward passes",
    "2": "Improve my players ability to be ready to become the first defender",
    "3": "Improve my players ability to provide cover in a 2v2 situation",
    "4": "Improve my players ability to provide cover and prevent forward actions",
  },
};

const DIPLOMA_BLOCK_OPTIONS_B = ["Block 1", "Block 2", "Block 3"];
// A Diploma now runs 3 blocks (it used to be 4). Records that already hold
// Block 4 data keep it: see diplomaBlocksFor.
const DIPLOMA_BLOCK_OPTIONS_A = ["Block 1", "Block 2", "Block 3"];
const LEGACY_A_BLOCK = "Block 4";
function recordHasBlock(t, block) {
  return !!t && ["blockStatuses", "blockNotes", "blockEngagement"].some(k => t[k] && t[k][block] !== undefined && t[k][block] !== null && t[k][block] !== "");
}
// Block list for a Coaches Progress record, or a course group of records.
function diplomaBlocksFor(courseTitle, recordOrRecords) {
  if (isBDiploma(courseTitle)) return DIPLOMA_BLOCK_OPTIONS_B;
  if (!isADiploma(courseTitle)) return [];
  const recs = Array.isArray(recordOrRecords) ? recordOrRecords : [recordOrRecords];
  return recs.some(r => recordHasBlock(r, LEGACY_A_BLOCK)) ? [...DIPLOMA_BLOCK_OPTIONS_A, LEGACY_A_BLOCK] : DIPLOMA_BLOCK_OPTIONS_A;
}
// Classroom engagement, ranked 0-3, recorded per block.
const ENGAGEMENT_LEVELS = [0, 1, 2, 3];
const ENGAGEMENT_TITLE = "Classroom engagement (0 = not engaged, 3 = highly engaged)";
// Only A Diploma records classroom engagement (B and C don't); any already stored on B/C is hidden.
const hasEngagement = (rec) => !!rec && isADiploma(rec.courseTitle);

// CET Assessment — FV's own tool for assessing a CET's coaching-conversation
// and session-design practice, distinct from the coach observation rubric.
const GRIP_ITEMS = [
  { key: "goals", label: "Goals", hint: "Clarity on what the session/conversation is working towards", img: "/images/grip-goals.png" },
  { key: "reflect", label: "Reflect/Review", hint: "Prompting the coach to reflect on their own practice", img: "/images/grip-reflect.png" },
  { key: "input", label: "Input", hint: "Options, research or outside perspective brought in", img: "/images/grip-input.png" },
  { key: "plan", label: "Plan", hint: "Clear, agreed next steps", img: "/images/grip-plan.png" },
];
// Suggested action-plan rows, drawn from the ratings and notes the assessor has entered.
// "na" = Needs attention, "dev" = Developing.
const GRIP_ACTIONS = {
  goals: { na: "Start each coaching conversation by agreeing the goal with the coach, and name it out loud before moving on.", dev: "Check the goal is clear and agreed at the start, and return to it at the end.", support: "GRIP guide; mentor observes an opening" },
  reflect: { na: "Ask the coach to reflect on their own practice first (what went well, what they'd change) before giving feedback.", dev: "Use more open questions so the coach does more of the reflecting.", support: "Open-questions practice with a peer" },
  input: { na: "After the coach has reflected, bring in options or an outside perspective (research, examples) and check it fits their context.", dev: "Offer two options rather than one, and ask which fits the coach's context.", support: "Collect a few go-to examples and resources" },
  plan: { na: "Finish every conversation with clear, agreed next steps: who does what, and by when.", dev: "Confirm the agreed steps and a follow-up date before closing.", support: "Use a simple next-steps template" },
};
function suggestActionRows(f) {
  const out = [];
  const lvl = (r) => r === "Needs attention" ? "na" : r === "Developing" ? "dev" : "";
  const rank = (r) => r === "Needs attention" ? 0 : 1;
  for (const i of GRIP_ITEMS) {
    const g = (f.grip || {})[i.key] || {};
    const l = lvl(g.rating);
    if (!l) continue;
    out.push({ rank: rank(g.rating), rating: g.rating, evidence: (g.note || "").trim(), focus: "GRIP: " + i.label, action: GRIP_ACTIONS[i.key][l], support: GRIP_ACTIONS[i.key].support });
  }
  const soc = f.sochangeit || {};
  if (lvl(soc.rating)) out.push({ rank: rank(soc.rating), rating: soc.rating, evidence: (soc.notes || "").trim(), focus: "SO CHANGE IT", action: "When a practice isn't working, change one SO CHANGE IT element at a time and talk through the effect with the coach.", support: "SO CHANGE IT prompt card" });
  if (["C", "B", "A"].includes(courseLevelFor(f.courseTitle))) {
    for (const i of CP_ITEMS) {
      const c = (f.coachingProcess || {})[i.key] || {};
      if (!lvl(c.rating)) continue;
      out.push({ rank: rank(c.rating), rating: c.rating, evidence: (c.evidence || "").trim(), focus: i.label, action: i.key === "process" ? "Walk the coach through the Coaching Process stages (Enter, Enhance/Educate, Ensure) and make each one visible in the session." : "Check each session against the 5 R's (Relevance, Realism, Repetition, Rewards, Reflection) when planning.", support: "Session plan review with a mentor" });
    }
  }
  const ebi = ((f.feedback || {}).ebi || "").trim();
  if (ebi) out.push({ rank: 2, rating: "", evidence: "", focus: "From EBI", action: ebi.length > 200 ? ebi.slice(0, 197).trimEnd() + "…" : ebi, support: "" });
  return out.sort((a, b) => a.rank - b.rank);
}
const CP_ITEMS = [
  { key: "process", label: "Coaching Process", hint: "Presenting: Engage, Explain, Exit · Coaching: Enter, Enhance/Educate, Ensure" },
  { key: "fiveRs", label: "Session Design (5 R's)", hint: "Content: Relevance, Realism, Repetition, Rewards, Reflection · Organisation" },
];
const CET_SOCHANGEIT_ITEMS = [
  { letter: "S", label: "Safety", desc: "Area, equipment, practice and weather considered." },
  { letter: "O", label: "Organised", desc: "Quick starts and planned transitions." },
  { letter: "C", label: "Coaching style", desc: "In-activity feedback, role models, pre-planned prompts." },
  { letter: "H", label: "How you score/win", desc: "Scoring opportunities/incentives adjusted." },
  { letter: "A", label: "Area", desc: "Size/shape of playing area varied." },
  { letter: "N", label: "Numbers", desc: "Team numbers changed to shift the challenge." },
  { letter: "G", label: "Game rules", desc: "Rules tweaked to refocus the practice." },
  { letter: "E", label: "Equipment", desc: "Equipment varied (goals, balls, markers)." },
  { letter: "I", label: "Inclusion", desc: "Players engaged in shaping the practice." },
  { letter: "T", label: "Time", desc: "Time constraints used to change intensity/focus." },
];
function courseLevelFor(title) {
  const t = (title || "").toLowerCase();
  if (isCDiploma(title)) return "C";
  if (isBDiploma(title)) return "B";
  if (isADiploma(title)) return "A";
  if (/goalkeep/.test(t) || /\bfogk\b/.test(t)) return "FoGK";
  if (/futsal/.test(t) || /\bfofu\b/.test(t)) return "FoFu";
  if (/foundation of football/.test(t) || /\bfof\b/.test(t)) return "FoF";
  return "Other";
}
function emptyCetAssessmentForm() {
  return {
    cetId: "", cetName: "", assessorName: "", courseId: "", courseTitle: "", courseNumber: "",
    memberFederation: DEFAULT_MEMBER_FEDERATION, date: "", time: "", venue: "",
    grip: { goals: { rating: "", note: "" }, reflect: { rating: "", note: "" }, input: { rating: "", note: "" }, plan: { rating: "", note: "" } },
    sochangeit: { rating: "", notes: "" },
    coachingProcess: { process: { rating: "", evidence: "" }, fiveRs: { rating: "", evidence: "" } },
    feedback: { www: "", ebi: "", general: "" },
    outcome: "",
    actionPlan: [],
    signAssessor: "", signDate: "", signCET: "", ackDiscussed: false,
  };
}

// RAPA — Risk Assessment Process App. Session-level risk assessments and
// incident reports, sharing CODA's existing CET list. Hazard catalogue
// proposals ("flagged" hazards) go to MA Admin for review, matching
// the original tool's "Executive Manager" role.
const RAPA_LIKELIHOODS = ["Almost Certain", "Likely", "Possible", "Unlikely", "Rare"];
const RAPA_CONSEQUENCES = ["Insignificant", "Minor", "Moderate", "Major", "Severe"];
const RAPA_RATING_GRID = [
  ["Moderate", "High", "High", "Extreme", "Extreme"],
  ["Moderate", "Moderate", "High", "High", "Extreme"],
  ["Low", "Moderate", "Moderate", "High", "High"],
  ["Low", "Low", "Moderate", "Moderate", "High"],
  ["Low", "Low", "Low", "Moderate", "Moderate"],
];
const RAPA_RATING_NAMES = ["Low", "Moderate", "High", "Extreme"];
const RAPA_DEFAULT_CATALOGUE = {
  pitch: { label: "Pitch, Surface & Equipment",
    typical: "Uneven or wet turf, exposed sprinkler heads, unsecured or damaged goals, worn matting, poor lighting for evening sessions.",
    controls: "Pre-session walk-through; goals anchored/certified; floodlight check before dusk sessions; equipment fault log.",
    stdRating1: "Moderate", stdRating2: "Low" },
  weather: { label: "Weather & Heat",
    typical: "Heat stress, dehydration, lightning, extreme wind affecting drills or observation equipment (cones, boards).",
    controls: "Apply FV/FA hot-weather guidelines; scheduled water breaks; lightning-detection stop/start protocol; session relocation plan.",
    stdRating1: "High", stdRating2: "Moderate" },
  firstaid: { label: "First Aid & Medical",
    typical: "Delayed response to injury; no defibrillator on site; concussion not correctly recognised or managed.",
    controls: "Confirm nearest AED location before session; at least one first-aid-trained tutor present; concussion recognition and return-to-play protocol referenced from FA guidelines.",
    stdRating1: "High", stdRating2: "Moderate" },
  supervision: { label: "Supervision Ratios",
    typical: "Insufficient adult-to-participant ratio for junior age groups during observation or training sessions.",
    controls: "Apply FV minimum ratios by age band; do not commence session until ratio is met.",
    stdRating1: "Moderate", stdRating2: "Low" },
  travel: { label: "Travel & Away Sessions",
    typical: "Off-site venues, driving fatigue, unfamiliar facilities, participant pick-up/drop-off arrangements.",
    controls: "Venue risk pre-check; travel time limits; documented pick-up/drop-off procedure.",
    stdRating1: "Moderate", stdRating2: "Low" },
  bullying: { label: "Bullying, Harassment & Confrontation",
    typical: "Bullying between participants; aggressive or confrontational behaviour from a participant, parent or coach towards a CET/TD.",
    controls: "Apply FA Member Protection Policy; de-escalation first, disengage and seek support second; incident report within 24 hours; referral to FV Integrity Unit where required.",
    stdRating1: "High", stdRating2: "Moderate" },
  singletutor: { label: "Single-Tutor Contingency",
    typical: "FV courses run with a minimum of two CETs. This hazard applies only to the exceptional case where one tutor is temporarily unaccompanied.",
    controls: "Pause 1:1 contact until the second tutor or an interim responsible adult is present; keep the group in an open, visible area; notify the TD immediately; document the gap duration.",
    stdRating1: "Moderate", stdRating2: "Low" },
  psychosocial: { label: "Psychosocial Load on Tutors",
    typical: "Stress arising from managing a Not Yet Competent outcome conversation, a complaint, or a confrontation.",
    controls: "Debrief support from TD; access to FV/FA member support contacts; rotation of difficult conversations where possible.",
    stdRating1: "Moderate", stdRating2: "Low" },
  other: { label: "Other / Unforeseen Hazard",
    typical: "A hazard not covered by the standard categories above.",
    controls: "Apply the general hierarchy of control: eliminate, substitute, engineer/isolate, administrative, then PPE.",
    stdRating1: null, stdRating2: null },
};
function rapaComputeRating(likelihood, consequence) {
  const li = RAPA_LIKELIHOODS.indexOf(likelihood);
  const ci = RAPA_CONSEQUENCES.indexOf(consequence);
  if (li === -1 || ci === -1) return "";
  return RAPA_RATING_GRID[li][ci];
}
function rapaRatingBadgeClass(rating) {
  if (rating === "Extreme") return "bg-red-100 text-red-700 border-red-300";
  if (rating === "High") return "bg-orange-100 text-orange-700 border-orange-300";
  if (rating === "Moderate") return "bg-amber-100 text-amber-700 border-amber-300";
  if (rating === "Low") return "bg-emerald-100 text-emerald-700 border-emerald-300";
  return "bg-slate-100 text-slate-500 border-slate-200";
}
function emptyRapaAssessmentForm() {
  return {
    session: "", courseLevel: "", venue: "", date: "", leadCetId: "", leadCetName: "",
    secondCet: "Y", ageGroups: "", participants: "", memberFederation: DEFAULT_MEMBER_FEDERATION,
    hazards: [], assessorName: "", assessorDate: "", execSignoff: "", status: "submitted",
  };
}
function emptyRapaIncidentForm() {
  return {
    course: "", ref: "", reportDate: "", venue: "", leadCoachId: "", leadCoachName: "",
    p1Name: "", p1Age: "", p1Role: "Participant", p1Contact: "", p1Address: "", p1Emergency: "", p1Parent: "",
    p2Name: "", p2Age: "", p2Role: "", p2Contact: "", p2Address: "", p2Emergency: "", p2Parent: "",
    incDate: "", incTime: "", incLoc: "", incActivity: "", incDesc: "",
    typeInjury: false, typeNearMiss: false, typeEquip: false, typeBehaviour: false, typeEnv: false, typeOther: false, typeOtherSpec: "",
    injNature: "", injPart: "", injFirstAid: "", injFirstAider: "", injAmbulance: "", injTreatment: "",
    action: "", equip: "", witnesses: [],
    repNameId: "", repName: "", repRole: "", repDate: "",
    status: "submitted", officeNotes: "", equipRestocked: false, memberFederation: DEFAULT_MEMBER_FEDERATION,
  };
}
function emptyRapaProposalForm() {
  return {
    name: "", category: "", desc: "", controls: "", suggestedRating1: "", suggestedRating2: "",
    proposedById: "", proposedByName: "", date: "", status: "pending", relatedAssessmentId: "", relatedHazardNote: "",
  };
}

// RAPA field formats: dates as DD/MM/YY, times as 12-hour with am/pm,
// phone/contact numbers as alphanumeric. Native <input type="date"> can't
// show a 2-digit year, so these are masked text inputs instead.
function rapaMaskDate(raw) {
  const digits = (raw || "").replace(/\D/g, "").slice(0, 6);
  if (digits.length > 4) return `${digits.slice(0, 2)}/${digits.slice(2, 4)}/${digits.slice(4, 6)}`;
  if (digits.length > 2) return `${digits.slice(0, 2)}/${digits.slice(2, 4)}`;
  return digits;
}
function rapaIsValidDate(v) {
  if (!v) return true; // empty is handled by required-field checks elsewhere, not format checks
  if (!/^\d{2}\/\d{2}\/\d{2}$/.test(v)) return false;
  const [d, m] = v.split("/").map(Number);
  return d >= 1 && d <= 31 && m >= 1 && m <= 12;
}
function rapaMaskTime(raw) {
  return (raw || "").replace(/[^0-9:apmAPM ]/g, "").slice(0, 8);
}
function rapaIsValidTime(v) {
  if (!v) return true;
  return /^(1[0-2]|[1-9]):[0-5][0-9]\s?(am|pm|AM|PM)$/.test(v.trim());
}
function rapaMaskAlphanumeric(raw) {
  return (raw || "").replace(/[^a-zA-Z0-9]/g, "");
}


function isBDiploma(name) {
  return /\bb diploma\b/i.test(name || "");
}
function isADiploma(name) {
  return /\ba diploma\b/i.test(name || "");
}
function isCDiploma(name) {
  return /\bc diploma\b/i.test(name || "");
}

// Course numbers / names are matched ignoring case and surrounding spaces.
function cnKey(v) { return String(v == null ? "" : v).trim().toLowerCase(); }
function cnEq(a, b) { return cnKey(a) === cnKey(b); }

// Tidy text people type in by hand so it reads properly. Only words typed all in
// lower- or upper-case are touched; mixed-case words (McDonald, FIFA-style codes in
// course names) are left as typed.
function capWord(w) {
  const lower = w.toLowerCase();
  const mc = /^mc[a-z]/.test(lower) ? "Mc" + lower.charAt(2).toUpperCase() + lower.slice(3) : null;
  return mc || lower.charAt(0).toUpperCase() + lower.slice(1);
}
function tidyPersonName(str) {
  return String(str || "").trim().replace(/\s+/g, " ").split(" ").map(tok =>
    tok.split(/([-'’])/).map(part => (/[a-z]/i.test(part) && (part === part.toLowerCase() || part === part.toUpperCase()) && part.length > 1) ? capWord(part) : (part.length === 1 && /[a-z]/.test(part) ? part.toUpperCase() : part)).join("")
  ).join(" ");
}
const COURSE_SMALL_WORDS = new Set(["and", "of", "the", "for", "in", "to", "a", "at", "on", "or"]);
function tidyCourseText(str) {
  return String(str || "").trim().replace(/\s+/g, " ").split(" ").map((tok, i) => {
    if (!/[a-z]/.test(tok) || /[A-Z]/.test(tok)) return tok;       // no letters, or already has capitals
    if (i > 0 && COURSE_SMALL_WORDS.has(tok)) return tok;
    return tok.split("/").map(part => part.replace(/[a-z]/, c => c.toUpperCase())).join("/"); // keeps a leading ' or digit
  }).join(" ");
}

// Finds the submitted + draft observations behind one coursework checklist
// item (e.g. "34. Stop the counterattack") for a coach's course record.
function findItemObservations(observations, record, label) {
  const base = String(label || "").replace(REASSESSMENT_SUFFIX, "");
  const cn = (record.courseNumber || "").trim();
  const matches = (observations || []).filter(o => {
    if (o.coachId !== record.coachId) return false;
    if (cn ? !cnEq(o.courseNumber, cn) : (o.formalCourseName || "") !== record.courseTitle) return false;
    if (isCDiploma(record.courseTitle)) return base === "Practical Session";
    if (isAssessmentObsLabel(base)) {
      if (!((isBDiploma(record.courseTitle) || isADiploma(record.courseTitle)) && o.sessionType === "formal")) return false;
      const blk = assessmentObsBlockOf(base);
      return !blk || o.diplomaBlock === blk;
    }
    return (isBDiploma(record.courseTitle) || isADiploma(record.courseTitle)) && o.sessionTopic === base;
  }).sort((a, b) => new Date(b.date || 0) - new Date(a.date || 0));
  return {
    submitted: matches.find(o => o.status !== "draft") || null,
    draft: matches.find(o => o.status === "draft") || null,
  };
}

// Label that links to the item's observation report, plus an "(incomplete)"
// link when an unsubmitted draft exists so a CET can resume it.
// On-screen label: the "(Reassessment)" suffix reads "Reassessment Needed", bold.
function reassessNode(text) {
  const t = String(text || "");
  if (!t.endsWith(REASSESSMENT_SUFFIX)) return t;
  return <><span className="font-semibold">{t.slice(0, -REASSESSMENT_SUFFIX.length)}</span> <span className="font-bold underline underline-offset-4">(Reassessment Needed)</span></>;
}

function ItemObsLink({ observations, record, label, text, onViewReport, onEditDraft, className = "" }) {
  const { submitted, draft } = findItemObservations(observations, record, label);
  const shown = reassessNode(text || label);
  return (
    <>
      {submitted && onViewReport
        ? <button type="button" onClick={e => { e.preventDefault(); e.stopPropagation(); onViewReport(submitted.id); }} className={`underline decoration-dotted text-left hover:text-indigo-600 ${className}`}>{shown}</button>
        : <span>{shown}</span>}
      {draft && onEditDraft && (
        <button type="button" onClick={e => { e.preventDefault(); e.stopPropagation(); onEditDraft(draft); }} className="ml-1 underline decoration-dotted font-semibold text-amber-700 hover:text-amber-800">(incomplete)</button>
      )}
    </>
  );
}

const CORRESPONDENCE_TYPES = ["Items outstanding", "Course completed", "Video resubmission", "Extension / deadline", "Other"];

// Correspondence only opens once the course itself is over (attendance 100%).
function correspondenceOpen(task) {
  return (task?.attendancePercent || 0) >= 100;
}

// Which email the coach is due, based on where their record sits post-course.
function suggestedCorrespondence(task, coachTopics) {
  const { done, total } = courseworkProgress(task, coachTopics);
  const items = total > 0 ? courseworkItems(task, coachTopics, task.team) : [];
  const nyc = items.some(i => i.outcome === "Not Yet Competent") || task.practicalSessionOutcome === "Not Yet Competent";
  const outstanding = items.filter(i => !i.done).map(i => i.label);
  const course = `${task.courseTitle}${task.courseNumber ? ` (#${task.courseNumber})` : ""}`;
  const first = (task.coachName || "").split(" ")[0] || "coach";
  if (total > 0 && done < total) {
    return { type: "Items outstanding", subject: `${course} - items outstanding`,
      body: `Hi ${first},\n\nThanks for attending ${course}. To complete the course you still need to finish:\n\n${outstanding.map(l => `- ${l}`).join("\n")}\n\nPlease let me know if you have any questions.\n\nKind regards` };
  }
  if (nyc) {
    return { type: "Video resubmission", subject: `${course} - resubmission required`,
      body: `Hi ${first},\n\nThanks for attending ${course}. One of your assessed items was marked Not Yet Competent. Please record a 20-25 minute session at your club and submit the video.\n\nKind regards` };
  }
  return { type: "Course completed", subject: `${course} - completed`,
    body: `Hi ${first},\n\nCongratulations, you have completed all requirements for ${course}.\n\nKind regards` };
}

function groupCoursesByNumber(completedTasks) {
  const map = {};
  completedTasks.forEach(t => {
    const num = (t.courseNumber || "").trim();
    if (!num) return;
    const mk = cnKey(num);
    if (!map[mk]) map[mk] = { courseNumber: num, courseTitle: t.courseTitle, records: [] };
    map[mk].records.push(t);
  });
  return Object.values(map);
}

// The Member Federation most of a course group's records are tagged to —
// used both for MF-grouped display and for MF/course visibility filtering.
function dominantMfForGroup(group) {
  const counts = {};
  group.records.forEach(t => { const k = t.memberFederation || ""; counts[k] = (counts[k] || 0) + 1; });
  return Object.entries(counts).sort((a, b) => b[1] - a[1])[0]?.[0] || "";
}

// Progress Tracking status was renamed "As Expected" -> "On Track"; records
// saved before the rename still hold the old value, so normalise on read.
function normProgress(s) { return s === "As Expected" ? "On Track" : s; }

// Newest course first. Courses carry no start date, so the course number is the
// order: the highest number is treated as the most recent. Numbers compare
// numerically (so "9" sits below "10"), and "2026-14" style numbers work too.
function courseNumericSort(a, b) {
  const x = String(a.courseNumber || ""), y = String(b.courseNumber || "");
  const xn = /^\d/.test(x), yn = /^\d/.test(y);
  if (xn !== yn) return xn ? -1 : 1; // numbered courses before free-text ones
  return y.localeCompare(x, undefined, { numeric: true });
}

const REASSESSMENT_SUFFIX = " (Reassessment)";

function isItemReassessed(record, item) {
  if (item.label === "Practical Session") return !!record.practicalReassessmentDone;
  return !!(record.sessionPlansReassessmentDone || {})[item.label];
}

// An item still blocks completion only while its outcome is Not Yet
// Competent AND its separate Reassessment tickbox (see courseworkItems)
// hasn't been signed off. The reassessment items themselves never count.
function hasUnresolvedNyc(record, items) {
  return items.some(i => !i.isReassessment && i.outcome === "Not Yet Competent" && !isItemReassessed(record, i));
}

function isCoachFullyComplete(record, coachTopics) {
  const { done, total } = courseworkProgress(record, coachTopics);
  if (total === 0) return false;
  const items = courseworkItems(record, coachTopics);
  const hasNYC = hasUnresolvedNyc(record, items);
  return record.attendancePercent >= 100 && done === total && !hasNYC;
}

function outstandingRequirements(t, coachTopics) {
  const reqs = [];
  if (t.attendancePercent < 100) reqs.push("Attendance");
  if (!isADiploma(t.courseTitle)) {
    if ((t.onlineModulesPercent || 0) < 100) reqs.push("Online Modules");
    if (!t.formativeAssessmentDone) reqs.push("Formative Assessment");
  }
  if (isCDiploma(t.courseTitle)) {
    if (t.practicalSessionOutcome === "Not Yet Competent") {
      reqs.push("redo Practical");
      if (!t.practicalReassessmentDone) reqs.push("Reassessment sign-off");
    }
    else if (!t.practicalSessionDone) reqs.push("Practical");
  } else if (isBDiploma(t.courseTitle) || isADiploma(t.courseTitle)) {
    const { done, total } = courseworkProgress(t, coachTopics);
    if (done < total) reqs.push("Coursework");
    if (hasUnresolvedNyc(t, courseworkItems(t, coachTopics))) reqs.push("Reassessment sign-off");
  }
  return reqs;
}

function outcomeBadgeClass(outcome) {
  if (outcome === "Highly Competent") return "bg-violet-100 text-violet-700";
  if (outcome === "Competent") return "bg-emerald-100 text-emerald-700";
  if (outcome === "Not Yet Competent") return "bg-red-100 text-red-700";
  return "bg-slate-100 text-slate-500";
}

// Checklist items carry a `group` tag so the UI can show them under
// subheaders instead of one long flat list. "topics" = the individually
// assessed items (Practical Session for C Diploma, each session topic for
// B/A Diploma) plus their Reassessment lines; "fixed" = the standard B/A
// coursework artefacts; "modules" = Online Modules / Formative Assessment.
// Per-course (by course number) switch for the newer checklist names:
// "Goalscoring Presentation" -> "Presentation" and numbered "Session N – topic".
// Off by default so existing courses are untouched; set from Coaches Progress.
let NEW_LABEL_COURSES = {};
function setNewLabelCourses(v) { NEW_LABEL_COURSES = v || {}; }

// Per CET (by name): submitted observations they have done / CET Observation
// assessments where they were the one observed. Shown in brackets after the
// CET's name wherever it appears. Refreshed on every App render.
let CET_OBS_COUNTS = {};
function setCetObsCounts(v) { CET_OBS_COUNTS = v || {}; }

// Assessment Observation (B / A Diploma checklist): every candidate must be
// observed at least once. Derived from submitted formal observations of that
// candidate on that course — key -> true when the latest one isn't Not Yet
// Competent. Refreshed on every App render. A manual tick on the record
// (assessmentObservationDone) also counts, for observations done off-system.
const ASSESSMENT_OBS_LABEL = "Assessment Observation";
let ASSESSMENT_OBS = {};
function setAssessmentObs(v) { ASSESSMENT_OBS = v || {}; }
function assessmentObsKey(coachId, courseNumber, courseTitle) {
  const cn = cnKey(courseNumber);
  return `${coachId}|${cn ? "n:" + cn : "t:" + (courseTitle || "")}`;
}
// B Diploma: the Assessment Observation is passed only by a submitted formal observation
// deemed competent (any one of them). If the latest is Not Yet Competent and none has passed,
// the key + "|nyc" flag is set so the checklist can show it and ask for a competent re-do.
function assessmentObsFromObservations(observations) {
  const m = {};
  const latest = {};
  (observations || []).forEach(o => {
    if (o.status === "draft" || o.sessionType !== "formal" || !o.coachId) return;
    const k = assessmentObsKey(o.coachId, o.courseNumber, o.formalCourseName);
    const t = new Date(o.date || 0).getTime();
    const competent = !!o.assessmentOutcome && o.assessmentOutcome !== "Not Yet Competent";
    const keys = [k];
    if (o.diplomaBlock) keys.push(k + "|" + o.diplomaBlock);
    keys.forEach(kk => {
      if (competent) m[kk] = true;
      if (!latest[kk] || t >= latest[kk].t) latest[kk] = { t, nyc: !competent };
    });
  });
  Object.keys(latest).forEach(k => { if (!m[k] && latest[k].nyc) m[k + "|nyc"] = true; });
  return m;
}
// A Diploma has one Assessment Observation per block ("Assessment Observation – Block 1"),
// B Diploma a single one. Per-block ticks live in record.assessmentObsBlocks; a submitted
// formal observation tagged with that Diploma Block also counts. The older single
// assessmentObservationDone flag is treated as the first block's.
const ASSESSMENT_OBS_SEP = " – ";
function assessmentObsLabelFor(block) { return block ? ASSESSMENT_OBS_LABEL + ASSESSMENT_OBS_SEP + block : ASSESSMENT_OBS_LABEL; }
function isAssessmentObsLabel(label) { return label === ASSESSMENT_OBS_LABEL || String(label || "").startsWith(ASSESSMENT_OBS_LABEL + ASSESSMENT_OBS_SEP); }
function assessmentObsBlockOf(label) { return label === ASSESSMENT_OBS_LABEL ? "" : String(label || "").slice((ASSESSMENT_OBS_LABEL + ASSESSMENT_OBS_SEP).length); }
// No course has a separate Assessment Observation checklist item any more (it was holding back
// completed coaches). The requirement to pass is unchanged: each B Diploma session must be
// observed and deemed competent, which is what the session items in the checklist track.
function assessmentObsBlocksFor(record) { return []; }
function hasAssessmentObs(record) { return false; }
function assessmentObsBlockDone(record, block) {
  if ((record.assessmentObsBlocks || {})[block]) return true;
  if (block === DIPLOMA_BLOCK_OPTIONS_A[0] && record.assessmentObservationDone) return true;
  return !!ASSESSMENT_OBS[assessmentObsKey(record.coachId, record.courseNumber, record.courseTitle) + "|" + block];
}
function assessmentObsDone(record) {
  const blocks = assessmentObsBlocksFor(record);
  if (blocks.length) return blocks.every(b => assessmentObsBlockDone(record, b));
  // No manual tick any more: only a submitted, competent formal observation passes it.
  return !!ASSESSMENT_OBS[assessmentObsKey(record.coachId, record.courseNumber, record.courseTitle)];
}
function assessmentObsNyc(record) {
  return !assessmentObsDone(record) && !!ASSESSMENT_OBS[assessmentObsKey(record.coachId, record.courseNumber, record.courseTitle) + "|nyc"];
}
// Highest course level a CET can present (covers the levels below it).
const CET_PRESENT_LEVELS = [
  { key: "FoF", rank: 1, label: "Foundation (FoF)" },
  { key: "C", rank: 2, label: "C Diploma" },
  { key: "B", rank: 3, label: "B Diploma" },
  { key: "A", rank: 4, label: "A Diploma" },
];
const cetLevelRank = (key) => (CET_PRESENT_LEVELS.find(l => l.key === key) || {}).rank || 0;
let CET_LEVELS = {};
function setCetLevels(v) { CET_LEVELS = v || {}; }
function cetLevelOf(name) { return CET_LEVELS[String(name || "").trim().toLowerCase()] || ""; }
// Course level needed to present a formal qualification, by its title.
function requiredCetLevelFor(courseTitle) {
  if (isADiploma(courseTitle)) return "A";
  if (isBDiploma(courseTitle)) return "B";
  if (isCDiploma(courseTitle)) return "C";
  return "";
}
function cetCountText(name) {
  const n = String(name || "").trim();
  if (!n) return name;
  const c = CET_OBS_COUNTS[n.toLowerCase()] || { obs: 0, seen: 0 };
  return `${n} (${c.obs} / ${c.seen})`;
}
// Plain-text version (for <option>s): counts plus the level letter.
function cetLabel(name) {
  const lvl = cetLevelOf(name);
  return cetCountText(name) + (lvl && String(name || "").trim() ? ` · ${lvl}` : "");
}
// Compliance dates (WWCC, First Aid) are stored as yyyy-mm-dd and shown as dd/mm/yyyy.
function fmtGbDate(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || "");
  return m ? `${m[3]}/${m[2]}/${m[1]}` : "";
}
// "none" = not recorded, "expired", "soon" (within 30 days), "ok".
function expiryStatus(iso) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso || "")) return "none";
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const d = new Date(iso + "T00:00:00");
  const days = Math.round((d - today) / 86400000);
  return days < 0 ? "expired" : days <= 30 ? "soon" : "ok";
}
const EXPIRY_STYLE = { none: "bg-slate-100 text-slate-500", expired: "bg-red-100 text-red-700", soon: "bg-amber-100 text-amber-800", ok: "bg-emerald-100 text-emerald-700" };
function ExpiryChip({ label, iso }) {
  const st = expiryStatus(iso);
  const text = st === "none" ? "not recorded" : st === "expired" ? `expired ${fmtGbDate(iso)}` : `expires ${fmtGbDate(iso)}`;
  return <span className={`text-[10px] font-semibold px-1.5 py-0.5 rounded-full ${EXPIRY_STYLE[st]}`}>{label}: {text}</span>;
}

function CetLevelPill({ name }) {
  const lvl = cetLevelOf(name);
  if (!lvl) return null;
  return <span title={`Can present up to ${(CET_PRESENT_LEVELS.find(l => l.key === lvl) || {}).label || lvl}`} className="inline-block align-middle text-[10px] font-bold leading-none px-1.5 py-0.5 rounded-full bg-yellow-300 text-black">{lvl}</span>;
}
// Name with counts and the coloured level pill.
function CetName({ name }) {
  if (!String(name || "").trim()) return null;
  return <>{cetCountText(name)} <CetLevelPill name={name} /></>;
}
function usesNewLabels(record) {
  const n = ((record && record.courseNumber) || "").trim();
  return !!(n && NEW_LABEL_COURSES[n] && (isBDiploma(record.courseTitle) || isADiploma(record.courseTitle)));
}
// Display name for a checklist label; the stored label (used as a data key) never changes.
function newLabelDisplay(record, label, topicsList) {
  if (!usesNewLabels(record)) return label;
  if (label === "Goalscoring Presentation") return "Presentation";
  const base = String(label || "").replace(REASSESSMENT_SUFFIX, "");
  const idx = (topicsList || []).indexOf(base);
  if (idx === -1) return label;
  return `Session ${idx + 1} – ${base}` + (base !== label ? REASSESSMENT_SUFFIX : "");
}
// Sheet-driven records (created by the newer coursework import) drop the old
// fixed items (Game Plan, Annual Plan, 6WC...) and instead carry whatever
// extra columns the coach sheet had as record.customItems = [{label, done}].
// Legacy records have no sheetDriven flag and are completely unaffected.
function courseworkItems(record, coachTopics, team) {
  let items = courseworkItemsRaw(record, coachTopics, team);
  if (record.sheetDriven) {
    const custom = (record.customItems || []).map(ci => ({ label: ci.label, done: !!ci.done, outcome: "", group: "custom" }));
    items = items.filter(i => i.group !== "fixed");
    const modIdx = items.findIndex(i => i.group === "modules");
    items.splice(modIdx === -1 ? items.length : modIdx, 0, ...custom);
  }
  if (!usesNewLabels(record)) return items;
  const topics = (coachTopics || []).slice(0, 4);
  return items.map(it => {
    const d = newLabelDisplay(record, it.label, topics);
    return d === it.label ? it : { ...it, display: d };
  });
}
function courseworkItemsRaw(record, coachTopics, team) {
  const onlineModulesItem = { label: "Online Modules", done: (record.onlineModulesPercent || 0) >= 100, outcome: "", percent: record.onlineModulesPercent || 0, group: "modules" };
  const formativeAssessmentItem = { label: "Formative Assessment", done: !!record.formativeAssessmentDone, outcome: "", group: "modules" };
  if (isCDiploma(record.courseTitle)) {
    const practicalOutcome = record.practicalSessionOutcome || "";
    // Once Not Yet Competent, the item's own done flag is permanently
    // false (and its checkbox disabled) — completion now flows through
    // the Reassessment tickbox instead, so this item ticks off with it.
    const practicalDone = practicalOutcome === "Not Yet Competent" ? !!record.practicalReassessmentDone : !!record.practicalSessionDone;
    const practicalItem = { label: "Practical Session", done: practicalDone, outcome: practicalOutcome, team: team || "", group: "topics" };
    const items = [practicalItem];
    if (practicalOutcome === "Not Yet Competent") {
      items.push({ label: "Practical Session" + REASSESSMENT_SUFFIX, done: practicalDone, outcome: "", isReassessment: true, group: "topics" });
    }
    items.push(onlineModulesItem, formativeAssessmentItem);
    return items;
  }
  if (isBDiploma(record.courseTitle) || isADiploma(record.courseTitle)) {
    const topics = (coachTopics || []).slice(0, 4);
    const sessionItems = [];
    topics.forEach(t => {
      const outcome = (record.sessionPlansOutcomes && record.sessionPlansOutcomes[t]) || "";
      const isNyc = outcome === "Not Yet Competent";
      // Same as the practical item above: a Not Yet Competent topic's own
      // done flag stays false, so once reassessed it ticks off via that
      // flag instead — keeping the item and its Reassessment line in sync.
      const done = isNyc
        ? !!(record.sessionPlansReassessmentDone && record.sessionPlansReassessmentDone[t])
        : !!(record.sessionPlansDone && record.sessionPlansDone[t]);
      sessionItems.push({ label: t, done, outcome, group: "topics" });
      if (isNyc) {
        sessionItems.push({
          label: t + REASSESSMENT_SUFFIX,
          done,
          outcome: "",
          isReassessment: true,
          group: "topics",
        });
      }
    });
    const fixedItems = [
      { label: "Goalscoring Presentation", done: !!record.goalscoringPresentationDone, outcome: "", team: team || "", group: "fixed" },
      { label: "Game Plan", done: !!record.gamePlanDone, outcome: "", group: "fixed" },
      { label: "Analysis Session Plan", done: !!record.analysisSessionPlanDone, outcome: "", group: "fixed" },
      { label: "Annual (Yearly) Plan", done: !!record.annualPlanDone, outcome: "", group: "fixed" },
      ...(isBDiploma(record.courseTitle) ? [{ label: "25 Min Coaching Session (Candidate Folder, Block 2→3)", done: !!record.coachingSession25MinDone, outcome: "", group: "fixed" }] : []),
      { label: "6WC (6 Week Cycle)", done: !!record.sixWeekCycleDone, outcome: "", group: "fixed" },
      { label: "with FC (football conditioning) details", done: !!record.fcDetailsDone, outcome: "", group: "fixed" },
    ];
    const blocks = assessmentObsBlocksFor(record);
    const observationItems = blocks.length
      ? blocks.map(b => ({ label: assessmentObsLabelFor(b), done: assessmentObsBlockDone(record, b), outcome: "", group: "observation" }))
      : hasAssessmentObs(record) ? [{ label: ASSESSMENT_OBS_LABEL, done: assessmentObsDone(record), outcome: assessmentObsNyc(record) ? "Not Yet Competent" : "", group: "observation" }] : [];
    // A Diploma has no Online Modules / Formative Assessment items.
    const moduleItems = isADiploma(record.courseTitle) ? [] : [onlineModulesItem, formativeAssessmentItem];
    return [...observationItems, ...sessionItems, ...fixedItems, ...moduleItems];
  }
  return [];
}

// Pure state-update for ticking a single coursework checklist item on/off —
// shared by the Course Report modal's per-coach checklist (Candidates
// Progress) and the Dashboard's Outstanding Coaches list, so ticking an item
// in either place updates the exact same record and both stay in sync.
// Callers are responsible for any access-gating and for actually saving the
// returned record via saveCompletedTasks.
function applyCourseworkToggle(task, label, coachTopics) {
  const topics = (coachTopics || []).slice(0, 4);
  if (task.sheetDriven && (task.customItems || []).some(ci => ci.label === label)) {
    return { ...task, customItems: task.customItems.map(ci => ci.label === label ? { ...ci, done: !ci.done } : ci), updatedAt: new Date().toISOString() };
  }
  if (isCDiploma(task.courseTitle) && label === "Practical Session" && task.practicalSessionOutcome === "Not Yet Competent") return task;
  if (topics.includes(label) && (task.sessionPlansOutcomes || {})[label] === "Not Yet Competent") return task;
  let updated = { ...task };
  if (label === "Practical Session" + REASSESSMENT_SUFFIX) {
    updated.practicalReassessmentDone = !task.practicalReassessmentDone;
  } else if (label.endsWith(REASSESSMENT_SUFFIX) && topics.includes(label.slice(0, -REASSESSMENT_SUFFIX.length))) {
    const topic = label.slice(0, -REASSESSMENT_SUFFIX.length);
    updated.sessionPlansReassessmentDone = { ...(task.sessionPlansReassessmentDone || {}), [topic]: !(task.sessionPlansReassessmentDone || {})[topic] };
  } else if (isCDiploma(task.courseTitle) && label === "Practical Session") {
    updated.practicalSessionDone = !task.practicalSessionDone;
  } else if (label === "Formative Assessment" && !isADiploma(task.courseTitle)) {
    updated.formativeAssessmentDone = !task.formativeAssessmentDone;
  } else if (isBDiploma(task.courseTitle) || isADiploma(task.courseTitle)) {
    if (isAssessmentObsLabel(label)) {
      // B Diploma: observation-driven only (a submitted observation deemed competent); no manual tick.
      const blk = assessmentObsBlockOf(label);
      if (blk) {
        const manual = { ...task, assessmentObsBlocks: { ...(task.assessmentObsBlocks || {}), [blk]: false }, assessmentObservationDone: false };
        if (assessmentObsBlockDone(manual, blk)) return task;
        updated.assessmentObsBlocks = { ...(task.assessmentObsBlocks || {}), [blk]: !(task.assessmentObsBlocks || {})[blk] };
        if (blk === DIPLOMA_BLOCK_OPTIONS_A[0]) updated.assessmentObservationDone = false;
      } else {
        return task; // observation-driven only, no manual tick
      }
    } else if (topics.includes(label)) {
      updated.sessionPlansDone = { ...(task.sessionPlansDone || {}), [label]: !(task.sessionPlansDone || {})[label] };
    } else if (label === "Goalscoring Presentation") updated.goalscoringPresentationDone = !task.goalscoringPresentationDone;
    else if (label === "Game Plan") updated.gamePlanDone = !task.gamePlanDone;
    else if (label === "Analysis Session Plan") updated.analysisSessionPlanDone = !task.analysisSessionPlanDone;
    else if (label === "Annual (Yearly) Plan") updated.annualPlanDone = !task.annualPlanDone;
    else if (label === "25 Min Coaching Session (Candidate Folder, Block 2→3)") updated.coachingSession25MinDone = !task.coachingSession25MinDone;
    else if (label === "6WC (6 Week Cycle)") {
      const next = !task.sixWeekCycleDone;
      updated.sixWeekCycleDone = next;
      if (!next) updated.fcDetailsDone = false;
    } else if (label === "with FC (football conditioning) details" && task.sixWeekCycleDone) {
      updated.fcDetailsDone = !task.fcDetailsDone;
    }
  }
  return { ...updated, updatedAt: new Date().toISOString() };
}

function computeSessionNumber(observations, coachId, courseNumber, currentId, currentDate) {
  const norm = (courseNumber || "").trim();
  if (!coachId || !norm) return null;
  let pool = observations.filter(o =>
    o.coachId === coachId &&
    cnEq(o.courseNumber, norm) &&
    (o.status !== "draft" || o.id === currentId)
  );
  if (!pool.some(o => o.id === currentId)) {
    pool = [...pool, { id: currentId, date: currentDate }];
  }
  const sorted = [...pool].sort((a, b) => {
    const da = new Date(a.date).getTime();
    const db = new Date(b.date).getTime();
    if (da !== db) return da - db;
    return a.id === currentId ? 1 : -1;
  });
  const idx = sorted.findIndex(o => o.id === currentId);
  return idx === -1 ? sorted.length : idx + 1;
}

// Member Federations for the PDF header logo — alphabetised by display name,
// defaulting to Football Victoria. Logo URLs are hotlinked from Football
// Australia's own member-federations page (footballaustralia.com.au) —
// same approach as the FV logo already used in the bulk History PDF export
// — rather than recreated graphics. If that page's images ever move, these
// would need updating the same way.
// `color` is each federation's own brand colour (sampled from their official
// logo/wordmark) so course/record views can carry the colour of whichever
// federation is actually running that course. `textColor` is a same-hue
// variant dark enough for on-white text where `color` itself (e.g. FWest's
// gold, FNSW's sky blue) wouldn't have enough contrast.
const MEMBER_FEDERATIONS = [
  { key: "Capital", label: "Capital Football", logoUrl: "https://footballaustralia.com.au/sites/default/files/styles/image_600x/public/2020-03/caplognpl.png?itok=72Yn6G9K", color: "#0039a6", textColor: "#0039a6" },
  { key: "FA", label: "Football Australia", logoUrl: "https://footballaustralia.com.au/sites/default/files/styles/image_300x/public/2020-12/18128_FA_Website-Header-Logo_FA.png?itok=18GbS1cR", color: "#10523c", textColor: "#10523c" },
  { key: "FNSW", label: "Football NSW", logoUrl: "https://footballaustralia.com.au/sites/default/files/styles/image_600x/public/2019-07/FNSW%20-%20500x500_0.png?itok=gZT5_9tI", color: "#6ab3e8", textColor: "#1c6fa8" },
  { key: "FNT", label: "Football Northern Territory", logoUrl: "https://footballaustralia.com.au/sites/default/files/styles/image_600x/public/2019-06/FFNT-500x500.png?itok=4jv-0bEU", color: "#dc4405", textColor: "#dc4405" },
  { key: "FQ", label: "Football Queensland", logoUrl: "https://footballaustralia.com.au/sites/default/files/styles/image_600x/public/2019-06/FQ-500x500.png?itok=1tFQhETo", color: "#88133d", textColor: "#88133d" },
  { key: "FSA", label: "Football South Australia", logoUrl: "https://footballaustralia.com.au/sites/default/files/styles/image_600x/public/2019-11/FootballSA-520x520.png?itok=7701s1eg", color: "#ce192f", textColor: "#ce192f" },
  { key: "FTas", label: "Football Tasmania", logoUrl: "https://footballaustralia.com.au/sites/default/files/styles/image_600x/public/2019-06/FT-500x500.png?itok=ApnEG5Y_", color: "#009a44", textColor: "#009a44" },
  { key: "FV", label: "Football Victoria", logoUrl: "https://footballaustralia.com.au/sites/default/files/styles/image_600x/public/2022-05/FFV-Memfed-BrandedCard.png?itok=XO8-QVPx", color: "#004890", textColor: "#004890" },
  { key: "FWest", label: "Football West", logoUrl: "https://footballaustralia.com.au/sites/default/files/styles/image_600x/public/2019-06/FW-500x500.png?itok=u-RYKimY", color: "#f8b800", textColor: "#8a6d00" },
  { key: "NNSWF", label: "Northern NSW Football", logoUrl: "https://footballaustralia.com.au/sites/default/files/styles/image_600x/public/2020-06/Untitled-14.jpg?itok=Df5mdHPr", color: "#e81820", textColor: "#e81820" },
];
const DEFAULT_MEMBER_FEDERATION = "FV";
const NEUTRAL_MF_COLOR = "#94a3b8";
const NEUTRAL_MF_TEXT_COLOR = "#64748b";
function memberFederationLogo(key) {
  return (MEMBER_FEDERATIONS.find(m => m.key === key) || MEMBER_FEDERATIONS.find(m => m.key === DEFAULT_MEMBER_FEDERATION)).logoUrl;
}
// Used to colour course/record views by whichever federation is running that
// course — never for CET Observation or RAPA, which stay neutral regardless
// of federation. Falls back to a neutral slate for records with no MF set.
function memberFederationColor(key) {
  return MEMBER_FEDERATIONS.find(m => m.key === key)?.color || NEUTRAL_MF_COLOR;
}
function memberFederationTextColor(key) {
  return MEMBER_FEDERATIONS.find(m => m.key === key)?.textColor || NEUTRAL_MF_TEXT_COLOR;
}

// Shared <style> block for both the single-observation report and the
// candidate checklist/history report — keeps them visually consistent and
// avoids the two drifting apart when one gets updated.
const REPORT_STYLE_TAG = `<style>
        @page { size: A4; margin: 16mm; }
        * { box-sizing: border-box; }
        body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, Arial, sans-serif; color: #1e293b; background: #f8fafc; }
        .page { max-width: 800px; margin: 0 auto; padding: 28px; }
        .header { display: flex; align-items: center; gap: 12px; border-bottom: 2px solid #0f172a; padding-bottom: 16px; margin-bottom: 18px; }
        .header-icon { width: 44px; height: 44px; border-radius: 9px; background: #fff; border: 1px solid #e2e8f0; display: flex; align-items: center; justify-content: center; flex-shrink: 0; overflow: hidden; }
        .header-icon img { max-width: 100%; max-height: 100%; object-fit: contain; }
        h1 { margin: 0; font-size: 21px; }
        .subtitle { color: #64748b; font-size: 13px; margin: 2px 0 0; }
        .type-badge { margin-left: auto; display: inline-block; line-height: 1; font-size: 11px; font-weight: 700; padding: 6px 12px 8px; border-radius: 999px; background: #eef2ff; color: #4338ca; white-space: nowrap; }
        .meta-grid { display: flex; flex-wrap: wrap; gap: 14px; margin: 18px 0; }
        .meta-grid > div { flex: 1 1 calc(33.333% - 10px); min-width: 150px; }
        .meta-label { font-size: 10px; font-weight: 700; text-transform: uppercase; letter-spacing: .04em; color: #4f46e5; margin: 0 0 2px; }
        .meta-value { font-size: 13px; font-weight: 600; color: #1e293b; margin: 0; }
        .section { margin: 20px 0; }
        .section-title { font-size: 14px; font-weight: 700; color: #1e293b; margin: 0 0 10px; display: flex; align-items: center; justify-content: space-between; }
        .score-total { font-size: 14px; font-weight: 700; }
        .info-box { border-radius: 10px; border: 1px solid #e0e7ff; background: #eef2ff; padding: 12px; font-size: 13px; margin-bottom: 12px; }
        .info-box-label { font-size: 11px; font-weight: 700; color: #4338ca; margin: 0 0 4px; }
        .plan-fields-grid { display: flex; flex-wrap: wrap; gap: 10px; }
        .plan-field-card { border: 1px solid #e2e8f0; border-radius: 10px; padding: 10px 12px; background: #f8fafc; break-inside: avoid; flex: 1 1 calc(50% - 5px); min-width: 200px; }
        .plan-field-label { font-size: 10.5px; font-weight: 700; color: #64748b; margin: 0 0 3px; }
        .plan-field-value { font-size: 12.5px; color: #1e293b; margin: 0; white-space: pre-wrap; }
        .plan-field-sub { font-size: 11px; color: #64748b; margin: 4px 0 0; }
        .chip-slate { display: inline-block; line-height: 1; font-size: 11px; font-weight: 600; padding: 4px 10px 6px; border-radius: 999px; background: #e2e8f0; color: #334155; margin: 0 6px 4px 0; }
        .action-plan-box { border: 1px solid #e2e8f0; border-radius: 10px; padding: 12px 14px; background: #fff; }
        .areas-grid { display: flex; flex-wrap: wrap; gap: 10px; }
        .area-card { border: 1px solid #e2e8f0; border-radius: 10px; padding: 12px; background: #fff; break-inside: avoid; flex: 1 1 calc(50% - 5px); min-width: 200px; }
        .area-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 3px; }
        .area-name { font-weight: 700; font-size: 13px; }
        .area-desc { font-size: 10.5px; color: #64748b; margin: 0 0 6px; }
        .area-descriptor { font-style: italic; font-size: 11px; color: #64748b; background: #f8fafc; border-radius: 6px; padding: 6px 8px; margin: 0 0 6px; }
        .area-notes { font-size: 12px; color: #475569; margin: 0; }
        .badge { display: inline-block; line-height: 1; font-size: 10.5px; font-weight: 700; padding: 4px 9px 6px; border-radius: 999px; border: 1px solid transparent; white-space: nowrap; }
        .badge-0 { background: #fee2e2; color: #b91c1c; border-color: #fecaca; }
        .badge-1 { background: #ffedd5; color: #c2410c; border-color: #fed7aa; }
        .badge-2 { background: #fef9c3; color: #854d0e; border-color: #fde68a; }
        .badge-3 { background: #dcfce7; color: #15803d; border-color: #bbf7d0; }
        .badge-none { background: #f1f5f9; color: #64748b; border-color: #e2e8f0; }
        .two-col { display: flex; flex-wrap: wrap; gap: 12px; }
        .two-col > div { flex: 1 1 calc(50% - 6px); min-width: 200px; }
        .box { border-radius: 10px; padding: 12px; font-size: 12.5px; }
        .box-green { background: #ecfdf5; }
        .box-amber { background: #fffbeb; }
        .box-slate { background: #f8fafc; border: 1px solid #e2e8f0; }
        .box-title { font-size: 13px; font-weight: 700; margin: 0 0 6px; }
        .final-score-row { display: flex; flex-wrap: wrap; gap: 12px; margin: 16px 0; }
        .final-score-row > div { flex: 1 1 calc(50% - 6px); min-width: 200px; }
        .final-score-box { border-radius: 10px; padding: 12px; }
        .final-score-pass { background: #ecfdf5; border: 1px solid #bbf7d0; }
        .final-score-fail { background: #fef2f2; border: 1px solid #fecaca; }
        .final-score-label { font-size: 11px; color: #64748b; margin: 0 0 2px; }
        .final-score-value { font-size: 17px; font-weight: 800; margin: 0; }
        .final-score-value.pass { color: #15803d; }
        .final-score-value.fail { color: #b91c1c; }
        .outcome-box { border: 1px solid #e2e8f0; border-radius: 10px; padding: 12px; display: flex; align-items: center; justify-content: space-between; }
        .outcome-badge { display: inline-block; line-height: 1; font-size: 13px; font-weight: 700; padding: 6px 14px 8px; border-radius: 999px; }
        .outcome-highly { background: #ede9fe; color: #6d28d9; }
        .outcome-competent { background: #dcfce7; color: #15803d; }
        .outcome-continuing { background: #fef3c7; color: #b45309; }
        .outcome-notyet { background: #fee2e2; color: #b91c1c; }
        .outcome-neutral { background: #f1f5f9; color: #64748b; }
        .pathway-box { border-radius: 10px; padding: 14px; background: #f5f3ff; border: 1px solid #ddd6fe; margin: 16px 0; }
        .pathway-title { font-size: 13px; font-weight: 700; color: #6d28d9; margin: 0 0 8px; }
        .pathway-chip { display: inline-block; line-height: 1; font-size: 11.5px; font-weight: 700; padding: 5px 12px 7px; border-radius: 999px; background: #ede9fe; color: #6d28d9; border: 1px solid #ddd6fe; margin: 0 6px 6px 0; }
        ol.action-plan { margin: 0; padding-left: 18px; font-size: 12.5px; }
        ol.action-plan li { margin-bottom: 6px; }
        .signature-row { display: flex; flex-wrap: wrap; gap: 20px; border-top: 1px solid #e2e8f0; padding-top: 14px; margin-top: 20px; }
        .signature-row > div { flex: 1 1 calc(50% - 10px); min-width: 150px; }
        .signature-label { font-size: 11px; color: #64748b; margin: 0 0 2px; }
        .signature-name { font-size: 13px; font-weight: 600; margin: 0; }
        .signature-script { font-family: "Brush Script MT", cursive; font-size: 22px; margin: 0; }
        .footer-note { text-align: center; font-size: 10.5px; color: #64748b; border-top: 1px solid #e2e8f0; margin-top: 24px; padding-top: 12px; }
        @media print { body { background: #fff; } .page { padding: 0; max-width: none; } }
      </style>`;

const COACH_LEVEL_OPTIONS = [
  "AFC/FA C Diploma",
  "AFC/FA B Diploma",
  "AFC/FA A Diploma",
  "AFC/FA Pro Diploma",
  "UEFA C Licence",
  "UEFA B Licence",
  "UEFA A Licence",
  "UEFA Pro Licence",
];

const AFC_LEVEL_OPTIONS = COACH_LEVEL_OPTIONS.filter(o => !/^UEFA/i.test(o));
const UEFA_LEVEL_OPTIONS = COACH_LEVEL_OPTIONS.filter(o => /^UEFA/i.test(o));

// Accreditation-level picker: AFC/FA levels up front; the UEFA licences sit
// in a second drop-down that only opens after "UEFA Badges…" is chosen.
// value / onChange use the same strings as before ("" | option | "__other__").
function AccreditationLevelSelect({ value, onChange, placeholder }) {
  const isUefa = UEFA_LEVEL_OPTIONS.includes(value);
  const [uefaOpen, setUefaOpen] = useState(isUefa);
  const showUefa = uefaOpen || isUefa;
  const cls = "w-full border border-slate-300 rounded-lg px-3 py-2 text-sm bg-white";
  return (
    <div className="flex flex-col gap-2">
      <select value={showUefa ? "__uefa__" : value} className={cls}
        onChange={e => {
          const v = e.target.value;
          if (v === "__uefa__") { setUefaOpen(true); if (!isUefa) onChange(""); }
          else { setUefaOpen(false); onChange(v); }
        }}>
        <option value="">{placeholder}</option>
        {AFC_LEVEL_OPTIONS.map(opt => <option key={opt} value={opt}>{opt}</option>)}
        <option value="__uefa__">UEFA Badges…</option>
        <option value="__other__">Other (type your own)</option>
      </select>
      {showUefa && (
        <select value={isUefa ? value : ""} onChange={e => onChange(e.target.value)} className={cls}>
          <option value="">Select UEFA licence...</option>
          {UEFA_LEVEL_OPTIONS.map(opt => <option key={opt} value={opt}>{opt}</option>)}
        </select>
      )}
    </div>
  );
}

function isOverseasLicence(level) {
  return /uefa/i.test(level || "");
}

const EDUCATOR_ROLES = {
  informal: ["Coach Education Tutor (CET)", "Technical Director / Coaching Coordinator"],
  formal: ["Coach Education Tutor (CET)"],
};

const ADMIN_LOCKOUT_THRESHOLD = 3;
const ADMIN_LOCKOUT_MS = 30 * 60 * 1000;
// Admin PINs are never in the browser: the real admin list (with PINs) lives server-side and
// the browser only gets a PIN-free directory from /api/admin/directory.
const DEFAULT_ADMIN_SETTINGS = { admins: [], maxAdmins: 2, sessionHostName: "" };
const MAX_ADMINS = 2;
const MAX_COURSE_ADMINS_PER_MF = 4;
const DEFAULT_MF_SLOTS = { lead: 1, coordinator: 1 };
// Role colours follow the Okabe-Ito colour-blind-safe palette (blue, orange,
// bluish-green, reddish-purple), darkened for text contrast. Colour is never
// the only cue: each role also has its own shape symbol and a heavier border
// plus a tick when selected.
const ROLE_STYLE = {
  master:      { c: "#0072B2", bg: "#E3F0F8", sym: "\u25C6" },
  lead:        { c: "#A85F00", bg: "#FCEFD6", sym: "\u25B2" },
  coordinator: { c: "#00694F", bg: "#DCF1EA", sym: "\u25A0" },
  course:      { c: "#9A3F78", bg: "#F6E5EF", sym: "\u25CF" },
  fifa:        { c: "#004890", bg: "#E1EBF7", sym: "\u25C7" },
};
function roleBtnProps(role, selected, disabled) {
  const st = ROLE_STYLE[role];
  const base = "flex-1 text-xs font-semibold px-3 py-2 rounded-lg transition-colors";
  if (disabled) return { className: base + " cursor-not-allowed", style: { border: "1px solid #e2e8f0", color: "#cbd5e1", background: "#fff" } };
  return selected
    ? { className: base, style: { border: `2px solid ${st.c}`, color: st.c, background: st.bg } }
    : { className: base, style: { border: `1px solid ${st.c}66`, color: st.c, background: "#fff" } };
}
const SLOT_ROLE_LABELS = { lead: "MF Admin (TD/CEM)", coordinator: "MF Coordinator", course: "Course Admin" };
// Slots per Member Federation for one role. Saved overrides live in
// adminSettings.mfSlots[mfKey][role]; otherwise MF Admin and MF Coordinator
// default to 1 and Course Admin to the older single setting (4).
function mfSlotLimit(settings, mfKey, role) {
  const v = settings?.mfSlots?.[mfKey]?.[role];
  if (Number.isInteger(v) && v >= 1) return v;
  if (role === "course") return settings?.maxCourseAdminsPerMf || MAX_COURSE_ADMINS_PER_MF;
  return DEFAULT_MF_SLOTS[role] || 1;
}
function mfSlotCount(settings, mfKey, role) {
  return (settings?.admins || []).filter(a => a.role === role && (a.memberFederations || []).includes(mfKey)).length;
}
// Which roles' slot numbers this tier may change: MA all, MF Admin
// Coordinator + Course, MF Coordinator Course only. Non-master tiers are
// further limited to their own Member Federation(s) by the caller.
function slotRolesEditableBy(tier) {
  if (tier === "master") return ["lead", "coordinator", "course"];
  if (tier === "lead") return ["coordinator", "course"];
  if (tier === "coordinator") return ["course"];
  return [];
}

function migrateAdminSettings(raw) {
  if (!raw) return DEFAULT_ADMIN_SETTINGS;
  const admins = Array.isArray(raw.admins) ? raw.admins : [];
  const migratedAdmins = admins.map(a => {
    // Every admin from before the Master/Federation split becomes Master —
    // preserves exactly the full access they already had, nobody currently
    // working loses anything on this migration. The old "mf" role becomes
    // "lead" (MF Admin), same scope and behaviour, just renamed.
    if (typeof a === "string") return { name: a, pin: "", role: "master" };
    const role = (a.role === "mf" || a.role === "lead") ? "lead" : (a.role === "course" ? "course" : a.role === "coordinator" ? "coordinator" : a.role === "fifa" ? "fifa" : "master");
    const fifaFlag = a.fifaMentoring === true ? { fifaMentoring: true } : {};
    if (role === "fifa") return { name: a.name || "", pin: a.pin || "", role };
    if (role === "lead") return { name: a.name || "", pin: a.pin || "", role, memberFederations: a.memberFederations || [], ...fifaFlag };
    if (role === "coordinator") return { name: a.name || "", pin: a.pin || "", role, memberFederations: a.memberFederations || [], ...fifaFlag };
    if (role === "course") return { name: a.name || "", pin: a.pin || "", role, memberFederations: a.memberFederations || (a.memberFederation ? [a.memberFederation] : []), assignedCourseNumbers: a.assignedCourseNumbers || [], coordinatorMfs: Array.isArray(a.coordinatorMfs) ? a.coordinatorMfs : [], ...fifaFlag };
    return { name: a.name || "", pin: a.pin || "", role: "master" };
  }).filter(a => a.name);
  return {
    admins: migratedAdmins,
    maxAdmins: raw.maxAdmins || MAX_ADMINS,
    maxCourseAdminsPerMf: raw.maxCourseAdminsPerMf || MAX_COURSE_ADMINS_PER_MF,
    mfSlots: raw.mfSlots && typeof raw.mfSlots === "object" ? raw.mfSlots : {},
    sessionHostName: raw.sessionHostName || (migratedAdmins[0] && migratedAdmins[0].name) || "",
  };
}

// Three tiers: "master" (no role, or role isn't "lead"/"course") has full
// access everywhere; "lead" (MF Admin — an MF's Technical Director /
// Coach Education Manager) is scoped to one or more Member Federations;
// "course" (Course Admin, appointed by Master or Lead) is scoped to
// specific course numbers within one federation — narrower than Lead.
// Admin list order: Full Admins first, then each Member Federation (A-Z) with its
// MF Admin, MF Coordinator, then Course Admins; FIFA CEs last. Then by name.
// Which group an admin is listed under: "master", "fifa", an MF key, or "".
function adminGroupKey(a) {
  if (a.role === "master") return "master";
  if (a.role === "fifa") return "fifa";
  const mfs = [...(a.memberFederations || [])].sort((x, y) => MEMBER_FEDERATIONS.findIndex(m => m.key === x) - MEMBER_FEDERATIONS.findIndex(m => m.key === y));
  const others = mfs.filter(k => k !== "FA");
  if (mfs.includes("FA")) return others.length === 1 ? others[0] : "FA";
  return mfs[0] || "";
}
function sortAdminsByMf(admins) {
  const roleRank = { master: 0, lead: 1, coordinator: 2, course: 3, fifa: 4 };
  const mfRank = (a) => {
    const g = adminGroupKey(a);
    if (g === "master") return -1;
    if (g === "fifa") return 999;
    const i = MEMBER_FEDERATIONS.findIndex(m => m.key === g);
    return i >= 0 ? i : 998;
  };
  return [...admins].sort((a, b) =>
    mfRank(a) - mfRank(b) ||
    (roleRank[a.role] ?? 9) - (roleRank[b.role] ?? 9) ||
    String(a.name).localeCompare(String(b.name)));
}

function adminTier(adminMatch) {
  if (!adminMatch) return "master";
  if (adminMatch.role === "fifa") return "fifa";
  if (adminMatch.role === "lead") return "lead";
  if (adminMatch.role === "coordinator") return "coordinator";
  if (adminMatch.role === "course") return "course";
  return "master";
}
// FIFA CE is a separate permission from CODA admin rights. Full Admins
// (master) and FIFA CEs (tier "fifa", no CODA access) always have it; any
// other admin only if a Full Admin switched it on for them. This only decides
// what the UI shows: /api/fifa/* re-checks it on the server for every request.
function sessionHasFifa(session) {
  if (!session || session.kind !== "admin") return false;
  return session.tier === "master" || session.tier === "fifa" || session.fifaMentoring === true;
}
function sessionIsFifaOnly(session) {
  return !!session && session.kind === "admin" && session.tier === "fifa";
}
function isMasterAdmin(adminMatch) {
  return adminTier(adminMatch) === "master";
}
function isCourseAdmin(adminMatch) {
  return adminTier(adminMatch) === "course";
}
function isCoordinatorAdmin(adminMatch) {
  return adminTier(adminMatch) === "coordinator";
}
// MF-level access (Clear History, Remove All CETs, Merge Duplicate CETs) —
// Master always; Lead if the MF matches theirs. MF Coordinators do NOT get
// this — it's the one thing that separates them from MF Admin. Course
// Admins never get blanket MF access, only specific courses (see
// adminHasCourseAccess).
function adminHasMfAccess(adminMatch, mfKey) {
  const tier = adminTier(adminMatch);
  if (tier === "master") return true;
  if (tier === "lead") return (adminMatch.memberFederations || []).includes(mfKey);
  return false;
}
// Course-level access (Reopen Report, Export PDF, Progress Tracking) —
// Master always; Lead or Coordinator if the MF matches theirs (both can
// act on every course in their MF, just not the bulk-destructive actions
// above); Course Admin only if this specific course number is one of theirs.
// A Course Admin can be given MF Coordinator-level access for particular
// federations (coordinatorMfs), e.g. all courses in FV but only #306 in FA.
// Only federations they are also assigned to count.
function coordinatorMfsOf(adminOrSession) {
  if (!adminOrSession) return [];
  const own = adminOrSession.memberFederations || [];
  return (adminOrSession.coordinatorMfs || []).filter(k => own.includes(k));
}
function adminHasCourseAccess(adminMatch, courseNumber, mfKey) {
  const tier = adminTier(adminMatch);
  if (tier === "master") return true;
  if (tier === "lead" || tier === "coordinator") return (adminMatch.memberFederations || []).includes(mfKey);
  if (tier === "course") return (adminMatch.assignedCourseNumbers || []).some(n => cnEq(n, courseNumber)) || coordinatorMfsOf(adminMatch).includes(mfKey);
  return false;
}

// Admin PIN checks run on the server (/api/admin/verify): it holds the PINs, the
// support key and the lockout. Resolves { match } (the admin's role and scope,
// never a PIN) or { match: null, error, status }.
async function verifyAdmin(name, pin, purpose) {
  const n = (name || "").trim();
  const p = (pin || "").trim();
  if (!n || !p) return { match: null, error: "Enter your name and PIN.", status: 400 };
  try {
    const res = await fetch("/api/admin/verify", {
      method: "POST", credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: n, pin: p, purpose: purpose || "" }),
    });
    const j = await res.json().catch(() => ({}));
    const lockKey = n.toLowerCase();
    if (res.ok && j.admin) { delete SERVER_LOCKS[lockKey]; return { match: j.admin }; }
    if (j.lockedUntil) SERVER_LOCKS[lockKey] = { lockedUntil: j.lockedUntil };
    return { match: null, error: j.error || "Incorrect admin name or PIN.", status: res.status };
  } catch (e) {
    return { match: null, error: "Could not reach the server — check your connection and try again.", status: 0 };
  }
}

// The admin list as the server allows the browser to see it (no PINs).
async function loadAdminDirectory() {
  try {
    const res = await fetch("/api/admin/directory", { credentials: "same-origin", cache: "no-store" });
    if (!res.ok) return null;
    const j = await res.json();
    return j.settings || null;
  } catch (e) { return null; }
}
// Saves an admin-list change. The server re-checks who is asking and whether
// they may make this change. `pins` holds only NEW 6-digit PINs (lower-cased
// name -> PIN); existing PINs never come back to the browser.
async function postAdminSettings(creds, settings, pins) {
  const res = await fetch("/api/admin/settings", {
    method: "POST", credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: creds.name, pin: creds.pin, settings, pins: pins || {} }),
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(j.error || "Could not save admin settings.");
  return j.settings;
}

// CODA-wide sign-in session. Persisted in localStorage so people aren't
// re-prompted on every page load. Two kinds:
//   { kind: "cet", cetId, name, assignedCourseNumbers, coordinatorMfs } —
//     name-only, no PIN. Can do normal CET work (New Observation, their own
//     History) but sees NO course data unless granted (see sessionCanSeeRecord).
//   { kind: "admin", tier, name, memberFederations, memberFederation,
//     assignedCourseNumbers } — one of the 4 admin tiers, authenticated
//     with name+PIN, scoped by MF / course number.
const CODA_SESSION_KEY = "codaSession";
// The signed httpOnly cookie is the only proof of who you are; anything in
// localStorage is ignored (and cleared) so it can't be forged to look signed in.
function loadCodaSession() {
  if (typeof window === "undefined") return null;
  try { localStorage.removeItem(CODA_SESSION_KEY); } catch (e) {}
  return null;
}
function saveCodaSession(session) {
  if (typeof window === "undefined") return;
  try {
    localStorage.removeItem(CODA_SESSION_KEY);
  } catch (e) {}
}
// null return = unrestricted (sees every Member Federation). Only Lead/MF
// Admin and MF Coordinator are scoped this way; Course Admin is scoped by
// course number instead (see sessionVisibleCourseNumbers), and Master/CET
// sessions are always unrestricted.
function sessionVisibleMfKeys(session) {
  if (!session || session.kind !== "admin") return null;
  if (session.tier === "master") return null;
  if (session.tier === "lead" || session.tier === "coordinator") return session.memberFederations || [];
  if (session.tier === "course") return session.memberFederations || [];
  return null;
}
// null return = unrestricted. Only Course Admin is scoped this way.
function sessionVisibleCourseNumbers(session) {
  if (!session || session.kind !== "admin" || session.tier !== "course") return null;
  return session.assignedCourseNumbers || [];
}
// Applies both scoping rules to a single record. courseNumber/mfKey should
// be pulled from whatever field that record type uses for each.
// A CET signed in by name only has NO course access until a Full Admin, MF Admin
// or MF Coordinator grants it (selected course numbers, or every course in a
// federation). opts.noCourseOk lets observations that aren't tied to a course
// (informal club sessions) through; opts.own lets a CET see their own work.
function cetCourseGrant(session, courseNumber, mfKey) {
  return (session.assignedCourseNumbers || []).some(n => cnEq(n, courseNumber))
    || (session.coordinatorMfs || []).includes(mfKey);
}
function sessionCanSeeRecord(session, courseNumber, mfKey, opts) {
  if (session && session.kind === "cet") {
    if (opts && opts.own) return true;
    if (!cnKey(courseNumber)) return !!(opts && opts.noCourseOk);
    return cetCourseGrant(session, courseNumber, mfKey);
  }
  const courseFilter = sessionVisibleCourseNumbers(session);
  if (courseFilter) return courseFilter.some(n => cnEq(n, courseNumber)) || coordinatorMfsOf(session).includes(mfKey);
  const mfFilter = sessionVisibleMfKeys(session);
  if (mfFilter) return mfFilter.includes(mfKey);
  return true;
}

// Lockouts are decided by the server. When it says a name is locked we remember
// that here so the existing "locked for N minutes" messages keep working.
const SERVER_LOCKS = {};
function isLockedOut(adminLockouts, name) {
  const key = (name || "").trim().toLowerCase();
  if (!key) return false;
  const entry = SERVER_LOCKS[key] || adminLockouts[key];
  return !!(entry && entry.lockedUntil > Date.now());
}

function lockoutRemainingMinutes(adminLockouts, name) {
  const key = (name || "").trim().toLowerCase();
  const entry = SERVER_LOCKS[key] || adminLockouts[key];
  if (!entry || !entry.lockedUntil) return 0;
  return Math.max(1, Math.ceil((entry.lockedUntil - Date.now()) / 60000));
}

function isSessionHost(adminSettings, name) {
  return (adminSettings.sessionHostName || "").trim().toLowerCase() === (name || "").trim().toLowerCase();
}

const VIEW_MODES = [
  { id: "phone", label: "Phone", Icon: Smartphone, maxWidth: "max-w-sm" },
  { id: "tablet", label: "Tablet", Icon: Tablet, maxWidth: "max-w-2xl" },
  { id: "laptop", label: "Laptop", Icon: Laptop, maxWidth: "max-w-5xl" },
];
function maxWidthForViewMode(viewMode) {
  return VIEW_MODES.find(v => v.id === viewMode)?.maxWidth || "max-w-5xl";
}

const SOCHANGEIT_ITEMS = [
  { key: "safeStart", label: "Safe / Start" },
  { key: "observationOrganisation", label: "Observation / Organisation" },
  { key: "coachingStyle", label: "Coaching Style" },
  { key: "howToScore", label: "How to Score" },
  { key: "area", label: "Area" },
  { key: "numbers", label: "Numbers" },
  { key: "gameRules", label: "Game Rules" },
  { key: "engagement", label: "Engagement" },
  { key: "inclusion", label: "Inclusion" },
  { key: "time", label: "Time" },
];

function emptySochangeit() {
  const o = {};
  SOCHANGEIT_ITEMS.forEach(i => o[i.key] = false);
  return o;
}

function emptySessionPlan() {
  return {
    sessionObjective: "",
    numberOfPlayers: "", pitchLength: "", pitchWidth: "", additionalAreas: "", rulesConstraints: "", others: "",
    pitchGeography: [], pitchGeographyOther: "", zonesUsed: [], typeOfSession: [], progressiveType: [], pppType: [],
  };
}

function emptyIdp() {
  return {
    yearsCoaching: "",
    qualifications: "",
    mentor: "",
    strengths: "",
    performanceGap: "",
    goalsPlan: "",
    cetNotes: { strengths: "", performanceGap: "", goalsPlan: "" },
    fileName: "",
    fileText: "",
    updatedAt: "",
  };
}

// Tutor (CET) notes written against each IDP section, kept apart from the coach's own answers.
function idpHasCetNotes(idp) {
  const n = idp && idp.cetNotes;
  return !!(n && (n.strengths || n.performanceGap || n.goalsPlan));
}

function CetIdpNotes({ idp }) {
  if (!idpHasCetNotes(idp)) return null;
  const n = idp.cetNotes;
  return (
    <div className="rounded-md border border-amber-200 bg-amber-50 p-2 mt-1.5 space-y-1">
      <p className="text-xs font-semibold text-amber-800">CET notes</p>
      {n.strengths && <p className="text-xs text-slate-600 whitespace-pre-wrap"><strong className="underline">Strengths:</strong> {n.strengths}</p>}
      {n.performanceGap && <p className="text-xs text-slate-600 whitespace-pre-wrap"><strong className="underline">Performance Gap:</strong> {n.performanceGap}</p>}
      {n.goalsPlan && <p className="text-xs text-slate-600 whitespace-pre-wrap"><strong className="underline">Action plan:</strong> {n.goalsPlan}</p>}
    </div>
  );
}

// Note boxes for the IDP editors (one per section, action plan first).
function CetIdpNoteFields({ form, setNote }) {
  const n = form.cetNotes || {};
  const box = (key, label, rows) => (
    <div key={key}>
      <label className="text-xs font-medium text-amber-800 mb-1 block">{label}</label>
      <VoiceTextarea value={n[key] || ""} onChange={e => setNote(key, e.target.value)} rows={rows}
        className="w-full border border-amber-300 rounded-lg px-2.5 py-1.5 text-xs bg-white" />
    </div>
  );
  return (
    <div className="rounded-lg border border-amber-200 bg-amber-50/60 p-2.5 space-y-2">
      <p className="text-xs font-semibold text-amber-900">CET notes <span className="font-normal text-amber-800">(your own notes; the coach never sees these)</span></p>
      {box("goalsPlan", "Notes on the action plan (Goals / Plan)", 3)}
      {box("performanceGap", "Notes on the performance gap", 2)}
      {box("strengths", "Notes on strengths", 2)}
    </div>
  );
}

function idpHasCandidate(idp) {
  const c = idp && idp.candidate;
  return !!(c && (c.strengths || c.performanceGap || c.goalsPlan));
}

function idpHasContent(idp) {
  if (!idp) return false;
  return !!(idp.strengths || idp.performanceGap || idp.goalsPlan || idp.fileText || idpHasCandidate(idp) || idpHasCetNotes(idp));
}

// The performance-gap text used to suggest topics: the tutors' version plus what the coach wrote themselves.
function idpGapText(idp) {
  return [idp && idp.performanceGap, idp && idp.candidate && idp.candidate.performanceGap].filter(Boolean).join("\n");
}

// Calls the server routes that make, check and turn off a coach's IDP link.
async function idpLinkApi(body) {
  const r = await fetch("/api/idp-link", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || "Request failed");
  return j;
}

// What the coach wrote themselves through their IDP link, shown next to the tutors' IDP.
function CoachOwnAnswers({ idp }) {
  if (!idpHasCandidate(idp)) return null;
  const c = idp.candidate;
  const when = c.submittedAt ? new Date(c.submittedAt).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "";
  return (
    <div className="rounded-md border border-emerald-200 bg-emerald-50 p-2 mt-1.5 space-y-1">
      <p className="text-xs font-semibold text-emerald-800">Coach's own answers{when ? " · " + when : ""}</p>
      {c.strengths && <p className="text-xs text-slate-600 whitespace-pre-wrap"><strong className="underline">Strengths:</strong> {c.strengths}</p>}
      {c.performanceGap && <p className="text-xs text-slate-600 whitespace-pre-wrap"><strong className="underline">Performance Gap:</strong> {c.performanceGap}</p>}
      {c.goalsPlan && <p className="text-xs text-slate-600 whitespace-pre-wrap"><strong className="underline">Goals/Plan:</strong> {c.goalsPlan}</p>}
    </div>
  );
}

// Best-effort heuristic for pre-filling the IDP fields from an uploaded
// document's extracted text. Scans line-by-line for recognisable labels
// (e.g. "Strengths:", "Mentor", "Performance Gap") and captures either the
// rest of that line or the paragraph(s) following it, up to the next
// recognised label. Deliberately not clever about formatting variations
// beyond a handful of common synonyms per field — this is meant to save
// re-typing what's already in the document, not to replace reading it;
// callers only apply a result to a field the user hasn't already filled
// in themselves.
function parseIdpText(text) {
  const FIELD_LABELS = [
    { key: "yearsCoaching", labels: ["years coaching", "years of coaching", "coaching experience", "years' experience", "years experience"] },
    { key: "qualifications", labels: ["qualifications", "coaching qualifications", "accreditations", "accreditation"] },
    { key: "mentor", labels: ["assigned mentor", "mentors", "mentor"] },
    { key: "strengths", labels: ["key strengths", "strengths"] },
    { key: "performanceGap", labels: ["performance gap", "areas for development", "development areas", "development area", "areas to improve", "weaknesses"] },
    { key: "goalsPlan", labels: ["goals / plan", "goals/plan", "goals and plan", "goals & plan", "development plan", "planned outcomes", "goals", "plan"] },
  ];
  const allLabels = [];
  FIELD_LABELS.forEach(f => f.labels.forEach(l => allLabels.push({ key: f.key, label: l })));
  allLabels.sort((a, b) => b.label.length - a.label.length);

  const lines = (text || "").split(/\r?\n/);
  const matches = [];
  lines.forEach((line, i) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    for (const { key, label } of allLabels) {
      const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const re = new RegExp("^" + escaped + "\\s*[:\\-\u2013]?\\s*(.*)$", "i");
      const m = trimmed.match(re);
      if (m) {
        matches.push({ key, lineIndex: i, inline: m[1].trim() });
        break;
      }
    }
  });

  const result = {};
  matches.forEach((m, idx) => {
    const nextIdx = idx + 1 < matches.length ? matches[idx + 1].lineIndex : lines.length;
    // Ignore the FV IDP template's own instruction / example lines if a coach left them in.
    let bodyLines = lines.slice(m.lineIndex + 1, nextIdx).map(l => l.trim()).filter(Boolean)
      .filter(l => !/one point per line\.?$/i.test(l) && !/^[-\u2022\s]*example:/i.test(l));
    // An unrecognised ALL-CAPS heading line (e.g. "FA COACHING COURSE
    // COMPETENCIES") starts a different section, so stop there.
    const brk = bodyLines.findIndex(l => /[A-Z]/.test(l) && l === l.toUpperCase() && l.split(/\s+/).length <= 6 && !/^[-\u2013\u2014*\u2022\u25cf]/.test(l));
    if (brk >= 0) bodyLines = bodyLines.slice(0, brk);
    const parts = [m.inline, ...bodyLines].filter(Boolean);
    if (parts.length) {
      const joiner = bodyLines.some(l => /^[-\u2013\u2014*\u2022\u25cf]/.test(l)) ? "\n" : " ";
      result[m.key] = (result[m.key] ? result[m.key] + joiner : "") + parts.join(joiner);
    }
  });
  Object.keys(result).forEach(k => { result[k] = result[k].trim().slice(0, 2000); });
  return result;
}

function isTopicSuggestedByGap(topic, performanceGap) {
  if (!topic || !performanceGap) return false;
  const gapLower = performanceGap.toLowerCase();
  const topicWords = topic.toLowerCase().split(/[^a-z]+/).filter(w => w.length >= 4);
  return topicWords.some(w => gapLower.includes(w));
}

const SESSION_PLAN_FIELDS = [
  { key: "numberOfPlayers", label: "Number of Players", required: true },
  { key: "sizeOfPitch", label: "Size of Pitch", required: true },
  { key: "additionalAreas", label: "Additional Areas used (i.e. zones)", required: false },
  { key: "rulesConstraints", label: "Rules or Constraints", required: false },
  { key: "others", label: "Others", required: false },
];

const PITCH_GEOGRAPHY_OPTIONS = ["D3", "M3", "F3"];

function zoneThird(n) {
  if (n <= 6) return "D3";
  if (n <= 12) return "M3";
  return "F3";
}

function zoneNeighbors(n) {
  const cols = 6, rows = 3;
  const col = Math.floor((n - 1) / rows);
  const row = (n - 1) % rows;
  const neighbors = [];
  if (col > 0) neighbors.push((col - 1) * rows + row + 1);
  if (col < cols - 1) neighbors.push((col + 1) * rows + row + 1);
  if (row > 0) neighbors.push(col * rows + (row - 1) + 1);
  if (row < rows - 1) neighbors.push(col * rows + (row + 1) + 1);
  return neighbors;
}

const TYPE_OF_SESSION_OPTIONS = [
  "Progressive (PP/PG/GT/TG)",
  "Play / Practice / Play (PPP)",
  "Small Sided Game (SSG)",
  "Coach within Game",
  "Position Specific",
];

const PROGRESSIVE_SUBOPTIONS = ["Positioning Game (PG)", "Game Training (GT)"];
const PPP_SUBOPTIONS = ["Play / Practice", "Practice / Play"];

// Today's date as YYYY-MM-DD in the user's own timezone. (toISOString() is
// UTC, which is a day behind for anyone ahead of UTC until the afternoon.)
function todayLocalISO() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }

function downloadCsv(rows, filename) {
  const hasTopics = rows.some(r => Array.isArray(r.topics) && r.topics.length > 0);
  const hasFaNumbers = rows.some(r => (r.faNumber || "").toString().trim());
  const csv = Papa.unparse(rows.map(r => {
    const base = { Name: r.name || "", Club: r.club || "", Level: r.level || "" };
    if (hasTopics) base.Topics = (r.topics || []).join("; ");
    if (hasFaNumbers) base["FA Number"] = r.faNumber || "";
    return base;
  }));
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

function downloadGenericCsv(rows, filename) {
  const csv = Papa.unparse(rows);
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

function downloadHtml(html, filename) {
  const blob = new Blob([html], { type: "text/html" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

function coursesToCsvRows(courses) {
  return courses.map(c => ({
    Title: c.title || "",
    Provider: c.provider || "",
    Level: c.level || "",
    Description: c.description || "",
    "Assessment Areas": (c.areas || []).map(k => ASSESSMENT_AREAS.find(a => a.key === k)?.label).filter(Boolean).join("; "),
  }));
}

function sanitizeAlphanumeric(value) {
  return value.replace(/[^a-zA-Z0-9\s]/g, "");
}

function emptyAreas() {
  const o = {};
  ASSESSMENT_AREAS.forEach(a => o[a.key] = { score: null, notes: "" });
  return o;
}

function areasTotal(areas) {
  if (!areas) return 0;
  return ASSESSMENT_AREAS.reduce((sum, a) => sum + (typeof areas[a.key]?.score === "number" ? areas[a.key].score : 0), 0);
}

function totalForObs(o) {
  if (o.areas) return areasTotal(o.areas);
  return null;
}

// Running score of an unsubmitted draft: the total so far and how many of the areas have a score yet.
function draftScore(o) {
  const areas = (o && o.areas) || {};
  const scored = ASSESSMENT_AREAS.filter(a => typeof areas[a.key]?.score === "number").length;
  return { total: areasTotal(areas), scored, of: ASSESSMENT_AREAS.length };
}

function lowerFirst(s) {
  if (!s) return s;
  return s.charAt(0).toLowerCase() + s.slice(1);
}

const ACTION_LEAD_INS = {
  0: [
    (label) => `Your ${label} was not evident in this session. This needs direct attention — start by`,
    (label) => `Your ${label} did not meet the required standard here. To address this,`,
    (label) => `There was no clear evidence of ${label} in this session. Prioritise`,
    (label) => `Your ${label} needs to be rebuilt from the fundamentals. Focus first on`,
  ],
  1: [
    (label) => `Your ${label} is below the standard required and needs focused work. Start with`,
    (label) => `Your ${label} is inconsistent and needs to improve. A clear next step is`,
    (label) => `Your ${label} is not yet where it needs to be. Address this directly by`,
    (label) => `Your ${label} requires targeted improvement. The priority now is`,
  ],
  2: [
    (label) => `Your ${label} is in a genuinely good place — what do you think made it click today, and how could you repeat that? If you wanted to push it further, it might be worth considering`,
    (label) => `Solid work on your ${label}. If you had to explain your approach to another coach, what would you tell them? To take it to the next level, you could try`,
    (label) => `Your ${label} is working well for you — what's one small thing you noticed today that you could build on? One refinement that might add even more value is`,
    (label) => `You've got a good handle on your ${label} — how did it feel compared to your last few sessions? A small tweak worth exploring could be`,
  ],
  3: [
    (label) => `Your ${label} is a real strength — what do you think makes it click so consistently for you? Something worth reflecting on to keep it that way is`,
    (label) => `Excellent ${label}! If you had to explain your approach to another coach starting out, what would you say? To maintain that high standard, it could help to keep an eye on`,
    (label) => `Your ${label} stands out as a highlight — how do you keep that level up week to week? Worth thinking about going forward is`,
    (label) => `You're clearly confident with your ${label} — what's next for you to keep growing here? One thing to stay mindful of as you keep developing is`,
  ],
};

function actionLeadIn(score, areaLabel, variantIndex) {
  const label = areaLabel.toLowerCase();
  const templates = ACTION_LEAD_INS[score] || ACTION_LEAD_INS[1];
  const template = templates[variantIndex % templates.length];
  return template(label);
}

const NOTE_LEAD_INS = [
  (snippet) => `Here's something that needs direct attention: ${snippet}`,
  (snippet) => `This needs to be addressed: ${snippet}`,
  (snippet) => `A clear priority coming out of this session: ${snippet}`,
  (snippet) => `This requires focused follow-up: ${snippet}`,
];

const PLAN_LEAD_INS = [
  (snippet) => `Picking up from the plan, take a moment to reflect honestly: ${snippet}`,
  (snippet) => `Building on the session plan notes, ask yourself how this landed: ${snippet}`,
  (snippet) => `Following on from the plan, a good next step to think about could be: ${snippet}`,
  (snippet) => `As flagged in the plan notes, it may help to sit with this: ${snippet}`,
];

function generateActionPlan(areas, areasForDevelopmentText, planNotesText, isNotYetCompetent) {
  const scored = ASSESSMENT_AREAS
    .filter(a => typeof areas[a.key]?.score === "number")
    .map(a => ({ area: a, score: areas[a.key].score }))
    .sort((a, b) => a.score - b.score);

  const actions = scored.slice(0, 3).map(({ area, score }, i) => {
    const targetLevel = Math.min(score + 1, 3);
    const target = lowerFirst(area.descriptors[targetLevel].replace(/\.$/, ""));
    const variantIndex = Math.floor(Math.random() * 4) + i;
    const toneScore = isNotYetCompetent ? Math.min(score, 1) : score;
    return `${actionLeadIn(toneScore, area.label, variantIndex)} ${target}.`;
  });

  const note = (areasForDevelopmentText || "").trim();
  if (actions.length < 3 && note) {
    const snippet = note.length > 110 ? `${note.slice(0, 110).trim()}…` : note;
    const template = NOTE_LEAD_INS[Math.floor(Math.random() * NOTE_LEAD_INS.length)];
    actions.push(template(snippet));
  }

  const plan = (planNotesText || "").trim();
  if (actions.length < 3 && plan) {
    const snippet = plan.length > 110 ? `${plan.slice(0, 110).trim()}…` : plan;
    const template = PLAN_LEAD_INS[Math.floor(Math.random() * PLAN_LEAD_INS.length)];
    actions.push(template(snippet));
  }

  while (actions.length < 3) {
    actions.push("Take a moment to reflect on today's session as a whole — what's one thing you'd carry forward, and what might you try differently next time?");
  }
  return actions.slice(0, 3);
}

function pitchGeometry() {
  const cols = 6, rows = 3;
  const w = 600, h = 320, pad = 16;
  const innerW = w - pad * 2, innerH = h - pad * 2;
  const colW = innerW / cols, rowH = innerH / rows;
  const thirdW = innerW / 3;
  const cx = pad + innerW / 2, cy = pad + innerH / 2;

  const stripeCount = cols;
  const stripeW = innerW / stripeCount;
  const stripes = Array.from({ length: stripeCount }, (_, i) => ({ x: pad + i * stripeW, w: stripeW, dark: i % 2 === 0 }));

  const boxH = innerH * 0.62, boxW = innerW * 0.155;
  const sixH = innerH * 0.30, sixW = innerW * 0.055;
  const goalH = innerH * 0.18, goalW = 8;
  const arcR = innerH * 0.16;
  const cornerR = 10;

  return {
    cols, rows, w, h, pad, innerW, innerH, colW, rowH, thirdW, cx, cy, stripes,
    penaltyBoxes: [
      { x: pad, y: cy - boxH / 2, w: boxW, h: boxH },
      { x: pad + innerW - boxW, y: cy - boxH / 2, w: boxW, h: boxH },
    ],
    sixYardBoxes: [
      { x: pad, y: cy - sixH / 2, w: sixW, h: sixH },
      { x: pad + innerW - sixW, y: cy - sixH / 2, w: sixW, h: sixH },
    ],
    goals: [
      { x: pad - goalW, y: cy - goalH / 2, w: goalW, h: goalH },
      { x: pad + innerW, y: cy - goalH / 2, w: goalW, h: goalH },
    ],
    penaltySpots: [
      { x: pad + boxW * 0.62, y: cy },
      { x: pad + innerW - boxW * 0.62, y: cy },
    ],
    penaltyArcs: [
      `M ${pad + boxW} ${cy - arcR} A ${arcR} ${arcR} 0 0 1 ${pad + boxW} ${cy + arcR}`,
      `M ${pad + innerW - boxW} ${cy - arcR} A ${arcR} ${arcR} 0 0 0 ${pad + innerW - boxW} ${cy + arcR}`,
    ],
    cornerR,
    cornerArcs: [
      `M ${pad + cornerR} ${pad} A ${cornerR} ${cornerR} 0 0 1 ${pad} ${pad + cornerR}`,
      `M ${pad + innerW - cornerR} ${pad} A ${cornerR} ${cornerR} 0 0 0 ${pad + innerW} ${pad + cornerR}`,
      `M ${pad} ${pad + innerH - cornerR} A ${cornerR} ${cornerR} 0 0 0 ${pad + cornerR} ${pad + innerH}`,
      `M ${pad + innerW - cornerR} ${pad + innerH} A ${cornerR} ${cornerR} 0 0 1 ${pad + innerW} ${pad + innerH - cornerR}`,
    ],
    circleR: rowH * 0.75,
  };
}

function PitchZoneDiagram({ selectedZones = [], onToggleZone }) {
  const g = pitchGeometry();
  const { cols, rows, w, h, pad, innerW, innerH, colW, rowH, thirdW } = g;
  const interactive = typeof onToggleZone === "function";
  let zone = 0;
  const zones = [];
  for (let c = 0; c < cols; c++) {
    for (let r = 0; r < rows; r++) {
      zone += 1;
      zones.push({ n: zone, x: pad + c * colW, y: pad + r * rowH });
    }
  }
  return (
    <svg viewBox={`0 0 ${w} ${h + 36}`} className="w-full max-w-lg mx-auto">
      {g.stripes.map((s, i) => (
        <rect key={i} x={s.x} y={pad} width={s.w} height={innerH} fill={s.dark ? "#15a34a" : "#1cb355"} style={{ pointerEvents: "none" }} />
      ))}
      <rect x={pad} y={pad} width={innerW} height={innerH} fill="none" stroke="#ffffff" strokeWidth="2" style={{ pointerEvents: "none" }} />
      <line x1={pad + innerW / 2} y1={pad} x2={pad + innerW / 2} y2={pad + innerH} stroke="#ffffff" strokeWidth="2" style={{ pointerEvents: "none" }} />
      <circle cx={g.cx} cy={g.cy} r={g.circleR} fill="none" stroke="#ffffff" strokeWidth="2" style={{ pointerEvents: "none" }} />
      <circle cx={g.cx} cy={g.cy} r="3" fill="#ffffff" style={{ pointerEvents: "none" }} />
      {g.penaltyBoxes.map((b, i) => (
        <rect key={i} x={b.x} y={b.y} width={b.w} height={b.h} fill="none" stroke="#ffffff" strokeWidth="2" style={{ pointerEvents: "none" }} />
      ))}
      {g.sixYardBoxes.map((b, i) => (
        <rect key={i} x={b.x} y={b.y} width={b.w} height={b.h} fill="none" stroke="#ffffff" strokeWidth="2" style={{ pointerEvents: "none" }} />
      ))}
      {g.penaltySpots.map((p, i) => (
        <circle key={i} cx={p.x} cy={p.y} r="2.5" fill="#ffffff" style={{ pointerEvents: "none" }} />
      ))}
      {g.penaltyArcs.map((d, i) => (
        <path key={i} d={d} fill="none" stroke="#ffffff" strokeWidth="2" style={{ pointerEvents: "none" }} />
      ))}
      {g.cornerArcs.map((d, i) => (
        <path key={i} d={d} fill="none" stroke="#ffffff" strokeWidth="1.5" style={{ pointerEvents: "none" }} />
      ))}
      {g.goals.map((gl, i) => (
        <rect key={i} x={gl.x} y={gl.y} width={gl.w} height={gl.h} fill="#cbd5e1" stroke="#475569" strokeWidth="1.5" style={{ pointerEvents: "none" }} />
      ))}
      {zones.map(z => {
        const selected = selectedZones.includes(z.n);
        return (
          <rect key={z.n} x={z.x} y={z.y} width={colW} height={rowH}
            onClick={interactive ? () => onToggleZone(z.n) : undefined}
            fill={selected ? "transparent" : "#ffffff"}
            fillOpacity={selected ? 1 : 0.6}
            stroke={selected ? "#0f172a" : "#ffffff"} strokeOpacity={selected ? 1 : 0.35} strokeWidth={selected ? 3 : 1}
            style={{ cursor: interactive ? "pointer" : "default", pointerEvents: interactive ? "all" : "none" }}
          />
        );
      })}
      {zones.map(z => {
        const selected = selectedZones.includes(z.n);
        return (
          <text key={z.n} x={z.x + colW / 2} y={z.y + rowH / 2 + 5} textAnchor="middle" fontSize="14"
            fill={selected ? "#ffffff" : "#475569"} fontWeight={selected ? "800" : "500"}
            stroke={selected ? "#0f172a" : "none"} strokeWidth={selected ? 3 : 0} paintOrder="stroke" strokeLinejoin="round"
            style={{ pointerEvents: "none", userSelect: "none" }}>{z.n}</text>
        );
      })}
      <line x1={pad + thirdW} y1={pad} x2={pad + thirdW} y2={pad + innerH} stroke="#ffffff" strokeWidth="2" strokeDasharray="6,4" strokeOpacity="0.6" style={{ pointerEvents: "none" }} />
      <line x1={pad + thirdW * 2} y1={pad} x2={pad + thirdW * 2} y2={pad + innerH} stroke="#ffffff" strokeWidth="2" strokeDasharray="6,4" strokeOpacity="0.6" style={{ pointerEvents: "none" }} />
      <text x={pad + thirdW / 2} y={h + 22} textAnchor="middle" fontSize="14" fontWeight="600" fill="#475569">Defensive Third (D3)</text>
      <text x={pad + thirdW * 1.5} y={h + 22} textAnchor="middle" fontSize="14" fontWeight="600" fill="#475569">Middle Third (M3)</text>
      <text x={pad + thirdW * 2.5} y={h + 22} textAnchor="middle" fontSize="14" fontWeight="600" fill="#475569">Final Third (F3)</text>
    </svg>
  );
}

function buildPitchZoneSvg(selectedZones) {
  const g = pitchGeometry();
  const { cols, rows, w, h, pad, innerW, innerH, colW, rowH, thirdW } = g;
  let zone = 0;
  let rects = "", texts = "";
  for (let c = 0; c < cols; c++) {
    for (let r = 0; r < rows; r++) {
      zone += 1;
      const x = pad + c * colW, y = pad + r * rowH;
      const selected = (selectedZones || []).includes(zone);
      rects += `<rect x="${x}" y="${y}" width="${colW}" height="${rowH}" fill="${selected ? "transparent" : "#ffffff"}" fill-opacity="${selected ? 1 : 0.6}" stroke="${selected ? "#0f172a" : "#ffffff"}" stroke-opacity="${selected ? 1 : 0.35}" stroke-width="${selected ? 3 : 1}" />`;
      texts += `<text x="${x + colW / 2}" y="${y + rowH / 2 + 5}" text-anchor="middle" font-size="14" fill="${selected ? "#ffffff" : "#475569"}" font-weight="${selected ? "800" : "500"}"${selected ? ' stroke="#0f172a" stroke-width="3" paint-order="stroke" stroke-linejoin="round"' : ""}>${zone}</text>`;
    }
  }
  const stripes = g.stripes.map(s => `<rect x="${s.x}" y="${pad}" width="${s.w}" height="${innerH}" fill="${s.dark ? "#15a34a" : "#1cb355"}" />`).join("");
  const boxes = [...g.penaltyBoxes, ...g.sixYardBoxes].map(b => `<rect x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" fill="none" stroke="#ffffff" stroke-width="2" />`).join("");
  const spots = g.penaltySpots.map(p => `<circle cx="${p.x}" cy="${p.y}" r="2.5" fill="#ffffff" />`).join("");
  const arcs = [...g.penaltyArcs, ...g.cornerArcs].map(d => `<path d="${d}" fill="none" stroke="#ffffff" stroke-width="2" />`).join("");
  const goals = g.goals.map(gl => `<rect x="${gl.x}" y="${gl.y}" width="${gl.w}" height="${gl.h}" fill="#cbd5e1" stroke="#475569" stroke-width="1.5" />`).join("");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h + 36}" width="${w}" height="${h + 36}" font-family="Helvetica, Arial, sans-serif">
    ${stripes}
    <rect x="${pad}" y="${pad}" width="${innerW}" height="${innerH}" fill="none" stroke="#ffffff" stroke-width="2" />
    <line x1="${pad + innerW / 2}" y1="${pad}" x2="${pad + innerW / 2}" y2="${pad + innerH}" stroke="#ffffff" stroke-width="2" />
    <circle cx="${g.cx}" cy="${g.cy}" r="${g.circleR}" fill="none" stroke="#ffffff" stroke-width="2" />
    <circle cx="${g.cx}" cy="${g.cy}" r="3" fill="#ffffff" />
    ${boxes}${spots}${arcs}${goals}
    ${rects}${texts}
    <line x1="${pad + thirdW}" y1="${pad}" x2="${pad + thirdW}" y2="${pad + innerH}" stroke="#ffffff" stroke-width="2" stroke-dasharray="6,4" stroke-opacity="0.6" />
    <line x1="${pad + thirdW * 2}" y1="${pad}" x2="${pad + thirdW * 2}" y2="${pad + innerH}" stroke="#ffffff" stroke-width="2" stroke-dasharray="6,4" stroke-opacity="0.6" />
    <text x="${pad + thirdW / 2}" y="${h + 22}" text-anchor="middle" font-size="14" font-weight="600" fill="#475569">Defensive Third (D3)</text>
    <text x="${pad + thirdW * 1.5}" y="${h + 22}" text-anchor="middle" font-size="14" font-weight="600" fill="#475569">Middle Third (M3)</text>
    <text x="${pad + thirdW * 2.5}" y="${h + 22}" text-anchor="middle" font-size="14" font-weight="600" fill="#475569">Final Third (F3)</text>
  </svg>`;
  return `<img alt="Pitch zones used" src="data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}" width="500" height="${Math.round((h + 36) * 500 / w)}" style="width:500px;max-width:100%;height:auto;display:block;margin:0 auto;" />`;
}

// ── Supabase-backed storage layer ────────────────────────────────
// Every array-of-records collection (coaches, courses, cets/educators,
// observations, completedTasks) now gets ONE ROW PER RECORD in its own
// table — this is the actual fix for the multi-user data-loss issue, since
// two people editing different coaches/observations at once now touch
// different rows instead of racing to overwrite one shared JSON blob.
// Small singleton settings (admin list, lockouts, closed course numbers,
// the Lead-Admin session lock) live in one shared kv_settings table,
// keyed by name — low-traffic, admin-only writes, so blob-per-key is fine
// there.
const COLLECTION_TABLE_MAP = {
  coaches: "coaches",
  courses: "courses",
  educators: "cets",
  observations: "observations",
  completedTasks: "completed_tasks",
};
const CODA_STORAGE_KEYS = ["coaches", "courses", "educators", "observations", "completedTasks", "closedCourseNumbers"];
// adminSettings / adminLockouts (admin PINs) are deliberately not here: they are server-only, so backups and imports never carry or overwrite PINs.

async function loadCollectionSb(table) {
  let data;
  try { ({ rows: data } = await dataApi({ op: "list", table })); } catch (error) { console.error(`Load ${table} failed:`, error); return []; }
  // Soft-deleted (binned) records stay in Supabase but are invisible to
  // the rest of the app — this filter is the one place that enforces
  // that, so every other screen just sees the same "gone" behaviour it
  // always did.
  return (data || []).map(row => ({ ...row.data, id: row.id })).filter(item => !item.deletedAt);
}

// Bin-only loader — the mirror image of loadCollectionSb, returning ONLY
// the soft-deleted records, newest-deleted first.
async function loadBinnedItemsSb(table) {
  let data;
  try { ({ rows: data } = await dataApi({ op: "list", table })); } catch (error) { console.error(`Load binned ${table} failed:`, error); return []; }
  return (data || [])
    .map(row => ({ ...row.data, id: row.id }))
    .filter(item => item.deletedAt)
    .sort((a, b) => new Date(b.deletedAt) - new Date(a.deletedAt));
}

async function writeRecordSb(table, item) {
  try { await dataApi({ op: "upsert", table, item }); } catch (error) { console.error(`Write to ${table} failed:`, error); throw error; }
}

async function removeRecordSb(table, id) {
  try { await dataApi({ op: "remove", table, id }); } catch (error) { console.error(`Delete from ${table} failed:`, error); throw error; }
}

// Restore from the Bin — clears deletedAt and writes the record back to
// its normal, visible state.
async function restoreRecordSb(table, item) {
  const { deletedAt, ...rest } = item;
  await writeRecordSb(table, rest);
}

const BIN_RETENTION_DAYS = 30;
const BIN_RETENTION_MS = BIN_RETENTION_DAYS * 24 * 60 * 60 * 1000;

// The "simple purge" — runs whenever the Bin screen is opened rather than
// on a fixed schedule. Anything soft-deleted more than 30 days ago gets
// permanently, actually removed from Supabase at that point. Returns the
// still-recoverable items (already purged of anything expired).
async function loadBinnedItemsWithPurgeSb(table) {
  const binned = await loadBinnedItemsSb(table);
  const now = Date.now();
  const expired = binned.filter(item => now - new Date(item.deletedAt).getTime() > BIN_RETENTION_MS);
  if (expired.length) {
    await Promise.all(expired.map(item => removeRecordSb(table, item.id).catch(() => {})));
  }
  return binned.filter(item => now - new Date(item.deletedAt).getTime() <= BIN_RETENTION_MS);
}

// ---- Activity log (app-reported) ----------------------------------------
// Who is using the app right now, for the activity log. Set from the sign-in
// session; entries are tagged app-reported on the server because the browser
// writes data straight to the database and the server cannot verify those.
let ACTIVITY_WHO = null;
function setActivityWho(session) {
  if (!session || !session.name) { ACTIVITY_WHO = null; return; }
  ACTIVITY_WHO = { who: String(session.name), role: session.kind === "cet" ? "cet" : (session.tier || "admin") };
}
function reportActivity(action, detail) {
  if (typeof window === "undefined" || !ACTIVITY_WHO) return;
  try {
    fetch("/api/activity", {
      method: "POST", credentials: "same-origin", keepalive: true,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...ACTIVITY_WHO, action, detail: String(detail || "").slice(0, 280) }),
    }).catch(() => {});
  } catch (e) {}
}
// Tells the server this person is signed in right now (shown to MF Admin and above in Admin → Activity).
function sendPresence(signOut) {
  if (typeof window === "undefined" || !ACTIVITY_WHO) return;
  try {
    fetch("/api/presence", {
      method: "POST", credentials: "same-origin", keepalive: true,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ who: ACTIVITY_WHO.who, role: ACTIVITY_WHO.role, signOut: signOut === true }),
    }).catch(() => {});
  } catch (e) {}
}
const ACTIVITY_TABLE_LABEL = { observations: "observation", cets: "CET", coaches: "coach", courses: "course", completed_tasks: "course record", cet_assessments: "CET assessment" };
function obsBrief(o) {
  return [o.coachName || o.coachId, o.courseNumber || o.formalCourseName, o.sessionTopic].filter(Boolean).join(" · ");
}
// Compares what is about to be written with what was there and reports it.
function reportCollectionChange(table, oldArray, newArray) {
  if (!ACTIVITY_WHO) return;
  try {
    const label = ACTIVITY_TABLE_LABEL[table];
    if (!label) return;
    const oldById = new Map((oldArray || []).map(i => [i.id, i]));
    const newIds = new Set(newArray.map(i => i.id));
    const removed = (oldArray || []).filter(i => !newIds.has(i.id));
    if (removed.length) {
      const names = removed.slice(0, 3).map(i => table === "observations" ? obsBrief(i) : (i.name || i.coachName || i.courseNumber || i.id)).join("; ");
      const act = table === "observations" ? "Deleted observation" : table === "cets" ? "Deleted CET" : "Deleted course data";
      reportActivity(removed.length > 5 && table !== "observations" ? "Cleared data" : act, `${removed.length} ${label}${removed.length === 1 ? "" : "s"}: ${names}${removed.length > 3 ? "…" : ""}`);
    }
    if (table === "observations") {
      for (const o of newArray) {
        const before = oldById.get(o.id);
        if (!before) { if (o.status === "submitted") reportActivity(o.sharedSessionId ? "Submitted joint observation" : "Submitted observation", obsBrief(o)); continue; }
        if (before.status !== "submitted" && o.status === "submitted") reportActivity(o.sharedSessionId ? "Submitted joint observation" : "Submitted observation", obsBrief(o));
        else if (before.status === "submitted" && o.status !== "submitted") reportActivity("Reopened observation", obsBrief(o));
        else if (o.status === "submitted" && JSON.stringify(before) !== JSON.stringify(o)) reportActivity("Edited observation", obsBrief(o));
      }
    }
  } catch (e) {}
}

async function syncCollectionSb(table, oldArray, newArray) {
  reportCollectionChange(table, oldArray, newArray);
  const newIds = new Set(newArray.map(i => i.id));
  await Promise.all(newArray.map(i => writeRecordSb(table, i)));
  // Soft-delete: anything removed from the array is marked deletedAt
  // rather than actually removed from Supabase, so it's recoverable from
  // the Bin for 30 days. This one change is what makes every existing
  // delete pathway in the app — individual deletes, bulk Remove All,
  // Clear History, and the merge-duplicate tools — safely undoable,
  // without needing to touch each of those call sites individually.
  const toRemove = (oldArray || []).filter(i => !newIds.has(i.id));
  await Promise.all(toRemove.map(i => writeRecordSb(table, { ...i, deletedAt: new Date().toISOString() })));
}


// Saves only the records that actually changed, a few at a time, instead of
// rewriting the whole collection at once. Used by the attendance import, where
// rewriting every coach and task in parallel could overload the server.
async function syncChangedSb(table, oldArray, newArray) {
  reportCollectionChange(table, oldArray, newArray);
  const oldById = new Map((oldArray || []).map(i => [i.id, JSON.stringify(i)]));
  const changed = newArray.filter(i => oldById.get(i.id) !== JSON.stringify(i));
  const newIds = new Set(newArray.map(i => i.id));
  const toRemove = (oldArray || []).filter(i => !newIds.has(i.id)).map(i => ({ ...i, deletedAt: new Date().toISOString() }));
  const all = [...changed, ...toRemove];
  for (let k = 0; k < all.length; k += 6) {
    await Promise.all(all.slice(k, k + 6).map(i => writeRecordSb(table, i)));
  }
}

// Used by the Import Data tool specifically — adds/updates records from the
// imported file but never deletes anything already in the table. Restoring
// a backup should never be able to silently wipe out real data that was
// added after that backup was taken (e.g. a coach added directly in the
// live app since the export was made).
async function mergeCollectionSb(table, newArray) {
  reportActivity("Imported data", `${newArray.length} ${ACTIVITY_TABLE_LABEL[table] || table} record${newArray.length === 1 ? "" : "s"}`);
  await Promise.all(newArray.map(i => writeRecordSb(table, i)));
}

async function kvGet(key) {
  try { const j = await dataApi({ op: "kvGet", key }); return j.value == null ? null : j.value; } catch { return null; }
}

async function kvSet(key, value) {
  try { await dataApi({ op: "kvSet", key, value }); } catch (error) { console.error(`kvSet ${key} failed:`, error); }
}

async function kvDelete(key) {
  try { await dataApi({ op: "kvDelete", key }); } catch (error) { console.error(`kvDelete ${key} failed:`, error); }
}

export default function CoachObservationApp({ initialMemberFederation } = {}) {
  const [tabState, setTab] = useState(initialMemberFederation ? "newObs" : "dashboard");
  // Every tab opens at the top of the page, not wherever the previous tab was scrolled to.
  useEffect(() => { try { window.scrollTo({ top: 0, left: 0, behavior: "auto" }); } catch {} }, [tabState]);
  const [codaSession, setCodaSession] = useState(() => loadCodaSession());
  setActivityWho(codaSession);
  // Heartbeat while a signed-in tab is open and visible, about once a minute.
  useEffect(() => {
    if (!codaSession || !codaSession.name) return;
    const beat = () => { if (document.visibilityState === "visible") sendPresence(false); };
    beat();
    const id = setInterval(beat, 60000);
    document.addEventListener("visibilitychange", beat);
    return () => { clearInterval(id); document.removeEventListener("visibilitychange", beat); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [codaSession && codaSession.name, codaSession && codaSession.kind]);
  // A FIFA CE (no CODA rights) only ever sees the FIFA CE tab.
  const fifaOnly = sessionIsFifaOnly(codaSession);
  const tab = fifaOnly ? "fifa" : tabState;
  function handleSignedIn(session) {
    setLoading(true);
    setCodaSession(session);
  }

  function handleSignOut() {
    sendPresence(true);
    fetch("/api/auth/session", { method: "DELETE", credentials: "same-origin" }).catch(() => {});
    setCodaSession(null);
    refreshGateCets();
    setCoaches([]); setCourses([]); setEducators([]); setObservations([]); setCompletedTasks([]); setCetAssessments([]);
    setRapaAssessments([]); setRapaIncidents([]); setRapaProposals([]);
  }

  function detectViewMode() {
    if (typeof window === "undefined") return "laptop";
    const w = window.innerWidth;
    if (w < 640) return "phone";
    if (w < 1024) return "tablet";
    return "laptop";
  }
  const [viewMode, setViewMode] = useState(detectViewMode);
  const [fontScale, setFontScale] = useState(() => {
    if (typeof window === "undefined") return "normal";
    try { return localStorage.getItem("coda_font_scale") || "normal"; } catch { return "normal"; }
  });
  function handleFontScaleChange(scale) {
    setFontScale(scale);
    try { localStorage.setItem("coda_font_scale", scale); } catch {}
  }
  const [viewModeOverridden, setViewModeOverridden] = useState(false);

  useEffect(() => {
    function handleResize() {
      if (viewModeOverridden) return;
      setViewMode(detectViewMode());
    }
    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, [viewModeOverridden]);

  function handleViewModeChange(mode) {
    setViewModeOverridden(true);
    setViewMode(mode);
  }
  const [coaches, setCoaches] = useState([]);
  const [courses, setCourses] = useState([]);
  const [educators, setEducators] = useState([]);
  const [observations, setObservations] = useState([]);
  const [completedTasks, setCompletedTasks] = useState([]);
  const [cetAssessments, setCetAssessments] = useState([]);
  setCetLevels(useMemo(() => {
    const m = {};
    (educators || []).forEach(e => {
      const k = String(e.name || "").trim().toLowerCase();
      if (k && cetLevelRank(e.presentLevel) > cetLevelRank(m[k])) m[k] = e.presentLevel;
    });
    return m;
  }, [educators]));
  setCetObsCounts(useMemo(() => {
    const m = {};
    const bump = (name, key) => {
      const k = String(name || "").trim().toLowerCase();
      if (!k) return;
      (m[k] = m[k] || { obs: 0, seen: 0 })[key] += 1;
    };
    (observations || []).forEach(o => { if (o.status !== "draft") bump(o.coachEducatorName, "obs"); });
    (cetAssessments || []).forEach(a => bump(a.cetName, "seen"));
    return m;
  }, [observations, cetAssessments]));
  setAssessmentObs(useMemo(() => assessmentObsFromObservations(observations), [observations]));
  const [rapaAssessments, setRapaAssessments] = useState([]);
  const [rapaIncidents, setRapaIncidents] = useState([]);
  const [rapaProposals, setRapaProposals] = useState([]);
  const [rapaCatalogue, setRapaCatalogue] = useState(null);
  const [closedCourseNumbers, setClosedCourseNumbers] = useState([]);
  const [closedCourseBlocks, setClosedCourseBlocks] = useState({});
  const [newLabelCourses, setNewLabelCoursesState] = useState({});
  setNewLabelCourses(newLabelCourses);
  const [adminLockouts, setAdminLockouts] = useState({});
  const [adminSettings, setAdminSettings] = useState(DEFAULT_ADMIN_SETTINGS);

  // A signed-in admin's federations/courses are copied into their saved
  // session at sign-in, so changes made later (Edit Courses) never reached an
  // already-signed-in browser. Re-sync from the live admin settings whenever
  // they load or change.
  useEffect(() => {
    if (!codaSession || codaSession.kind !== "admin" || !adminSettings || !adminSettings.admins) return;
    const me = adminSettings.admins.find(x => (x.name || "").trim().toLowerCase() === (codaSession.name || "").trim().toLowerCase());
    if (!me) return;
    const mfs = me.memberFederations || [];
    const courses = me.assignedCourseNumbers || [];
    const tier = adminTier(me);
    const same = tier === codaSession.tier
      && JSON.stringify(mfs) === JSON.stringify(codaSession.memberFederations || [])
      && JSON.stringify(courses) === JSON.stringify(codaSession.assignedCourseNumbers || [])
      && JSON.stringify(me.coordinatorMfs || []) === JSON.stringify(codaSession.coordinatorMfs || [])
      && (me.fifaMentoring === true) === (codaSession.fifaMentoring === true);
    if (same) return;
    const next = { ...codaSession, tier, memberFederations: mfs, assignedCourseNumbers: courses, coordinatorMfs: me.coordinatorMfs || [], fifaMentoring: me.fifaMentoring === true };
    setCodaSession(next);
    saveCodaSession(next);
  }, [adminSettings]);
  // Same for a CET: their course grants live on their CET record, so keep the
  // saved session in step with it (grants given or taken away later).
  useEffect(() => {
    if (!codaSession || codaSession.kind !== "cet" || !codaSession.cetId) return;
    let cancelled = false;
    const sync = async () => {
      const g = await fetchCetGrant(codaSession.cetId);
      if (cancelled) return;
      if (JSON.stringify(g.assignedCourseNumbers) === JSON.stringify(codaSession.assignedCourseNumbers || [])
        && JSON.stringify(g.coordinatorMfs) === JSON.stringify(codaSession.coordinatorMfs || [])) return;
      const next = { ...codaSession, assignedCourseNumbers: g.assignedCourseNumbers, coordinatorMfs: g.coordinatorMfs };
      setCodaSession(next);
      saveCodaSession(next);
    };
    sync();
    const onVis = () => { if (document.visibilityState === "visible") sync(); };
    document.addEventListener("visibilitychange", onVis);
    return () => { cancelled = true; document.removeEventListener("visibilitychange", onVis); };
  }, [codaSession && codaSession.cetId]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [reportId, setReportId] = useState(null);
  const [historyCoachId, setHistoryCoachId] = useState(null);
  const [jumpTaskRef, setFocusTaskId] = useState(null);
  const [historyCetFilter, setHistoryCetFilter] = useState("");
  const [editingObservationId, setEditingObservationId] = useState(null);
  const [pendingCetDraftId, setPendingCetDraftId] = useState(null);
  const [historyAdminAutoOpen, setHistoryAdminAutoOpen] = useState(false);
  const [expandedLogisticsSections, setExpandedLogisticsSections] = useState(() => new Set());

  // Who am I? The server cookie decides. Data only loads once signed in.
  const [authReady, setAuthReady] = useState(false);
  const [gateCets, setGateCets] = useState([]);
  async function refreshGateCets() {
    try { const r = await fetch("/api/auth/cets", { credentials: "same-origin", cache: "no-store" }); const j = await r.json(); setGateCets(j.cets || []); } catch { setGateCets([]); }
  }
  useEffect(() => {
    ON_UNAUTH = () => { setCodaSession(null); refreshGateCets(); };
    (async () => {
      try {
        const r = await fetch("/api/auth/session", { credentials: "same-origin", cache: "no-store" });
        const j = await r.json();
        if (j.session) setCodaSession(sessionFromServer(j.session)); else refreshGateCets();
      } catch { refreshGateCets(); }
      setAuthReady(true);
    })();
    return () => { ON_UNAUTH = null; };
  }, []);
  useEffect(() => {
    if (!authReady) return;
    if (codaSession) loadAll(); else setLoading(false);
  }, [authReady, !!codaSession]);

  // Coaches can fill in their own IDP through a private link. Their answers are kept on the server
  // and merged into the coach records here, so they only ever change through this app's own saves.
  const coachesRef = useRef(coaches);
  coachesRef.current = coaches;
  async function refreshIdpSubmissions() {
    try {
      const { submissions } = await idpLinkApi({ action: "submissions" });
      if (!submissions || !submissions.length) return;
      const changed = [];
      const next = coachesRef.current.map(c => {
        const s = submissions.find(x => x.coachId === c.id);
        if (!s) return c;
        const have = c.idp && c.idp.candidate && c.idp.candidate.submittedAt;
        if (have && have >= s.submittedAt) return c;
        const nc = { ...c, idp: { ...emptyIdp(), ...(c.idp || {}), candidate: { ...s.submission, submittedAt: s.submittedAt } } };
        changed.push(nc);
        reportActivity(have ? "Coach updated their IDP" : "Coach submitted their IDP", c.name || c.id);
        return nc;
      });
      if (!changed.length) return;
      setCoaches(next);
      await Promise.all(changed.map(c => writeRecordSb("coaches", c)));
    } catch (e) { /* the link table may not exist yet; nothing to merge */ }
  }
  useEffect(() => {
    if (loading) return;
    refreshIdpSubmissions();
    const onFocus = () => refreshIdpSubmissions();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [loading]);

  async function loadAll() {
    setLoading(true);
    setError(null);
    try {
      const [c, co, ed, ob, ct, ca, ra, ri, rp, rcat, cc, cb, nlc, adm] = await Promise.all([
        loadCollectionSb("coaches"),
        loadCollectionSb("courses"),
        loadCollectionSb("cets"),
        loadCollectionSb("observations"),
        loadCollectionSb("completed_tasks"),
        loadCollectionSb("cet_assessments"),
        loadCollectionSb("rapa_assessments"),
        loadCollectionSb("rapa_incidents"),
        loadCollectionSb("rapa_proposals"),
        kvGet("rapaHazardCatalogue"),
        kvGet("closedCourseNumbers"),
        kvGet("closedCourseBlocks"),
        kvGet("newLabelCourses"),
        loadAdminDirectory(),
      ]);
      setCoaches(c || []);
      setCourses(co || []);
      setEducators(ed || []);
      setObservations(ob || []);
      setCompletedTasks(ct || []);
      setCetAssessments(ca || []);
      setRapaAssessments(ra || []);
      setRapaIncidents(ri || []);
      setRapaProposals(rp || []);
      setRapaCatalogue(rcat || null);
      setClosedCourseNumbers(cc || []);
      setClosedCourseBlocks(cb || {});
      setNewLabelCoursesState(nlc || {});
      setAdminSettings(adm ? migrateAdminSettings(adm) : DEFAULT_ADMIN_SETTINGS);
    } catch (e) {
      setError("Could not load data.");
    }
    setLoading(false);
  }

  // Same data refresh as loadAll, without the full-page loading state —
  // loadAll's spinner replaces the entire app (including whatever admin
  // panel is currently open), which is exactly wrong for "I just clicked
  // Restore in the Bin and want to stay right where I am."
  async function reloadCollectionsQuietly() {
    try {
      const [c, co, ed, ob, ct, ca] = await Promise.all([
        loadCollectionSb("coaches"),
        loadCollectionSb("courses"),
        loadCollectionSb("cets"),
        loadCollectionSb("observations"),
        loadCollectionSb("completed_tasks"),
        loadCollectionSb("cet_assessments"),
      ]);
      setCoaches(c || []);
      setCourses(co || []);
      setEducators(ed || []);
      setObservations(ob || []);
      setCompletedTasks(ct || []);
      setCetAssessments(ca || []);
    } catch (e) { /* the Bin's own local state already reflects the restore either way */ }
  }

  const saveCoaches = async (v, opts) => { setCoaches(v); await (opts && opts.changedOnly ? syncChangedSb : syncCollectionSb)("coaches", coaches, v); };
  const saveCourses = async (v) => { setCourses(v); await syncCollectionSb("courses", courses, v); };
  // Reverts the on-screen list and re-throws if the database write fails, so
  // callers can tell the user instead of showing a false "saved".
  const saveCetAssessments = async (v) => {
    const prev = cetAssessments;
    setCetAssessments(v);
    try { await syncCollectionSb("cet_assessments", prev, v); }
    catch (e) { setCetAssessments(prev); throw e; }
  };
  const saveRapaAssessments = async (v) => { setRapaAssessments(v); await syncCollectionSb("rapa_assessments", rapaAssessments, v); };
  const saveRapaIncidents = async (v) => { setRapaIncidents(v); await syncCollectionSb("rapa_incidents", rapaIncidents, v); };
  const saveRapaProposals = async (v) => { setRapaProposals(v); await syncCollectionSb("rapa_proposals", rapaProposals, v); };
  const saveRapaCatalogue = async (v) => { setRapaCatalogue(v); await kvSet("rapaHazardCatalogue", v); };
  const saveEducators = async (v) => { setEducators(v); await syncCollectionSb("cets", educators, v); };
  const saveObservations = async (v) => { setObservations(v); await syncCollectionSb("observations", observations, v); };
  const saveCompletedTasks = async (v, opts) => { setCompletedTasks(v); await (opts && opts.changedOnly ? syncChangedSb : syncCollectionSb)("completed_tasks", completedTasks, v); };
  const saveClosedCourseNumbers = async (v) => { setClosedCourseNumbers(v); await kvSet("closedCourseNumbers", v); };
  const saveNewLabelCourses = async (v) => { setNewLabelCoursesState(v); await kvSet("newLabelCourses", v); };
  const saveClosedCourseBlocks = async (v) => { setClosedCourseBlocks(v); await kvSet("closedCourseBlocks", v); };
  // Admin settings are saved through the server, which re-checks the caller.
  // Resolves once saved; throws (and rolls the screen back) if the server refuses.
  const saveAdminSettings = async (next, pins, creds) => {
    const prev = adminSettings;
    setAdminSettings(next);
    try {
      const saved = await postAdminSettings(creds, next, pins);
      setAdminSettings(migrateAdminSettings(saved));
    } catch (e) { setAdminSettings(prev); throw e; }
  };

  // Lockouts are enforced by the server now (/api/admin/verify), so there is
  // nothing to record here. Kept so existing props stay valid.
  async function recordAdminAttempt() {}

  const visibleObservations = observations.filter(o => o.status !== "draft");
  // A shared session's second-coach draft is opened together with the first coach's
  // draft (one form, a switch between the two), so list the pair once.
  const drafts = observations.filter(o => o.status === "draft" && !(o.sharedSecond && observations.some(p =>
    p.status === "draft" && !p.sharedSecond && p.sharedSessionId === o.sharedSessionId && p.coachId === o.sharedWithCoachId)));
  const editingObservation = editingObservationId ? observations.find(o => o.id === editingObservationId) : null;

  // `obs` is the record to open afterwards; `extra` are other records saved in the same
  // go (the second coach of a shared session).
  async function handleObservationSaved(obs, extra = []) {
    const incoming = [obs, ...extra];
    const nextObservations = [...observations];
    incoming.forEach(r => {
      const i = nextObservations.findIndex(o => o.id === r.id);
      if (i !== -1) nextObservations[i] = r; else nextObservations.push(r);
    });
    try {
      await saveObservations(nextObservations);
    } catch (err) {
      console.error("Failed to save observation:", err);
      setObservations(observations);
      alert("This observation could not be saved — please check your internet connection and try again. Nothing on this screen has been lost; just press Save again once you're back online.");
      return;
    }

    // Update the Completed Tasks checklist for every submitted record, then save once.
    let tasksNow = completedTasks;
    let tasksChanged = false;
    for (const rec of incoming) {
      const after = tasksAfterSubmit(tasksNow, rec);
      if (after) { tasksNow = after; tasksChanged = true; }
    }
    if (tasksChanged) await saveCompletedTasks(tasksNow);

    function tasksAfterSubmit(completedTasks, obs) {
    if (obs.status === "submitted" && obs.coachId && obs.sessionType === "formal" && obs.formalCourseName) {
      const matchIdx = completedTasks.findIndex(t =>
        t.coachId === obs.coachId &&
        ((obs.courseNumber && cnEq(t.courseNumber, obs.courseNumber)) ||
         (!obs.courseNumber && t.courseTitle === obs.formalCourseName))
      );

      // No matching Completed Tasks record used to mean the coursework
      // tick was silently skipped — most sessions get observed before
      // the coach has ever been manually added to Completed Tasks, so
      // that left the checklist quietly out of sync with reality. Create
      // the record here instead (attendance/Online Modules left blank
      // for the CET to fill in) so submitting the observation is enough
      // on its own.
      const isNewTask = matchIdx === -1;
      const coach = coaches.find(c => c.id === obs.coachId);
      const task = isNewTask
        ? {
            id: uid(),
            coachId: obs.coachId,
            coachName: coach ? coach.name : obs.coachName || "",
            courseTitle: obs.formalCourseName,
            courseNumber: obs.courseNumber || "",
            memberFederation: obs.memberFederation || DEFAULT_MEMBER_FEDERATION,
            attendancePercent: "",
            onlineModulesPercent: "",
            formativeAssessmentDone: false,
            videoLink: "",
            checkpoint: "",
            team: "",
            sessionPlansDone: {},
            sessionPlansOutcomes: {},
            goalscoringPresentationDone: false,
            gamePlanDone: false,
            analysisSessionPlanDone: false,
            annualPlanDone: false,
            coachingSession25MinDone: false,
            assessmentObservationDone: false,
            assessmentObsBlocks: {},
            sixWeekCycleDone: false,
            fcDetailsDone: false,
            practicalSessionDone: false,
            practicalSessionOutcome: "",
            practicalReassessmentDone: false,
            sessionPlansReassessmentDone: {},
            courseworkNotes: {},
            recommendNextLevel: false,
            recommendNextLevelNotes: "",
            // Join the course's checklist format: if the other coaches on this
            // course are sheet-driven, this auto-created record is too (same
            // custom items, all unticked) so the course stays consistent.
            ...((() => {
              const siblings = obs.courseNumber ? completedTasks.filter(t => cnEq(t.courseNumber, obs.courseNumber) && t.sheetDriven) : [];
              if (!siblings.length) return {};
              const labels = [];
              siblings.forEach(t => (t.customItems || []).forEach(ci => { if (!labels.includes(ci.label)) labels.push(ci.label); }));
              return { sheetDriven: true, customItems: labels.map(label => ({ label, done: false })) };
            })()),
          }
        : completedTasks[matchIdx];

      const updatedTask = { ...task };
      if ((isBDiploma(task.courseTitle) || isADiploma(task.courseTitle)) && obs.sessionTopic) {
        const isNyc = obs.assessmentOutcome === "Not Yet Competent";
        updatedTask.sessionPlansDone = { ...(task.sessionPlansDone || {}), [obs.sessionTopic]: !isNyc };
        updatedTask.sessionPlansOutcomes = { ...(task.sessionPlansOutcomes || {}), [obs.sessionTopic]: obs.assessmentOutcome || "" };
      } else if (isCDiploma(task.courseTitle)) {
        const isNyc = obs.assessmentOutcome === "Not Yet Competent";
        updatedTask.practicalSessionDone = !isNyc;
        updatedTask.practicalSessionOutcome = obs.assessmentOutcome || "";
      }
      updatedTask.updatedAt = new Date().toISOString();

      return isNewTask
        ? [...completedTasks, updatedTask]
        : completedTasks.map((t, i) => i === matchIdx ? updatedTask : t);
    }
    return null;
    }

    setEditingObservationId(null);
    setReportId(obs.id);
    setTab("report");
  }

  async function handleEditDraft(obs) {
    // Re-fetch this record fresh from Supabase before opening it for editing.
    // The in-memory `observations` array was loaded once on page load, so on a
    // device/tab that has been open a while it can be stale relative to edits
    // saved from another device. Without this, resuming a draft here seeds every
    // field from that stale snapshot, and saving later silently overwrites any
    // fields someone else already saved with the old values.
    //
    // A shared session's two coaches are edited in one form. If the second coach's
    // draft is opened while the first coach is still a draft, open the first coach's
    // (which loads both). The partner's record is refreshed too, since the form shows both.
    let target = obs;
    if (obs.status === "draft" && obs.sharedSecond && obs.sharedSessionId) {
      const primary = observations.find(o => o.status === "draft" && !o.sharedSecond
        && o.sharedSessionId === obs.sharedSessionId && o.coachId === obs.sharedWithCoachId);
      if (primary) target = primary;
    }
    const ids = [target.id, ...observations
      .filter(o => target.sharedSessionId && o.sharedSessionId === target.sharedSessionId && o.id !== target.id)
      .map(o => o.id)];
    let data = null;
    try { ({ rows: data } = await dataApi({ op: "get", table: "observations", ids })); } catch {}
    if (data && data.length) {
      const fresh = new Map(data.map(r => [r.id, { ...r.data, id: r.id }]));
      setObservations(prev => prev.map(o => (fresh.has(o.id) ? fresh.get(o.id) : o)));
    }
    setEditingObservationId(target.id);
    setTab("newObs");
  }

  function handleSubmitDraft(obsId) {
    saveObservations(observations.map(o => o.id === obsId ? { ...o, status: "submitted" } : o));
  }

  async function handleDeleteObservation(obsId) {
    const obsToDelete = observations.find(o => o.id === obsId);
    const nextObservations = observations.filter(o => o.id !== obsId);
    await saveObservations(nextObservations);

    if (obsToDelete && obsToDelete.status === "submitted" && obsToDelete.coachId) {
      const matchIdx = completedTasks.findIndex(t =>
        t.coachId === obsToDelete.coachId &&
        ((obsToDelete.courseNumber && cnEq(t.courseNumber, obsToDelete.courseNumber)) ||
         (!obsToDelete.courseNumber && t.courseTitle === obsToDelete.formalCourseName))
      );
      if (matchIdx !== -1) {
        const task = completedTasks[matchIdx];
        const updatedTask = { ...task };

        const sameSlot = (o) => o.status === "submitted" && o.coachId === obsToDelete.coachId &&
          ((obsToDelete.courseNumber && cnEq(o.courseNumber, obsToDelete.courseNumber)) ||
           (!obsToDelete.courseNumber && o.formalCourseName === obsToDelete.formalCourseName));

        if ((isBDiploma(task.courseTitle) || isADiploma(task.courseTitle)) && obsToDelete.sessionTopic) {
          const remaining = nextObservations
            .filter(o => sameSlot(o) && o.sessionTopic === obsToDelete.sessionTopic)
            .sort((a, b) => new Date(b.date) - new Date(a.date));
          const nextDone = { ...(task.sessionPlansDone || {}) };
          const nextOutcomes = { ...(task.sessionPlansOutcomes || {}) };
          if (remaining.length > 0) {
            nextDone[obsToDelete.sessionTopic] = remaining[0].assessmentOutcome !== "Not Yet Competent";
            nextOutcomes[obsToDelete.sessionTopic] = remaining[0].assessmentOutcome || "";
          } else {
            delete nextDone[obsToDelete.sessionTopic];
            delete nextOutcomes[obsToDelete.sessionTopic];
          }
          updatedTask.sessionPlansDone = nextDone;
          updatedTask.sessionPlansOutcomes = nextOutcomes;
        } else if (isCDiploma(task.courseTitle)) {
          const remaining = nextObservations.filter(sameSlot).sort((a, b) => new Date(b.date) - new Date(a.date));
          if (remaining.length > 0) {
            updatedTask.practicalSessionDone = remaining[0].assessmentOutcome !== "Not Yet Competent";
            updatedTask.practicalSessionOutcome = remaining[0].assessmentOutcome || "";
          } else {
            updatedTask.practicalSessionDone = false;
            updatedTask.practicalSessionOutcome = "";
          }
        }

        updatedTask.updatedAt = new Date().toISOString();
        await saveCompletedTasks(completedTasks.map((t, i) => i === matchIdx ? updatedTask : t));
      }
    }

    if (reportId === obsId) setTab("dashboard");
  }

  function handleBulkDeleteCompletedTasks(ids) {
    const idSet = new Set(ids);
    saveCompletedTasks(completedTasks.filter(t => !idSet.has(t.id)));
  }

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50">
        <div className="flex flex-col items-center gap-3 text-slate-500">
          <Loader2 className="w-8 h-8 animate-spin" />
          <p className="text-sm">Loading...</p>
        </div>
      </div>
    );
  }

  if (!codaSession) {
    return (
      <SignInGate educators={gateCets} adminSettings={adminSettings} adminLockouts={adminLockouts}
        recordAdminAttempt={recordAdminAttempt} onSignedIn={handleSignedIn} />
    );
  }

  return (
    <div
        className="min-h-screen bg-slate-50"
        style={{
          zoom: fontScale === "large" ? 1.15 : fontScale === "xlarge" ? 1.3 : 1,
        }}
      >
      <Header tab={tab} setTab={setTab} viewMode={viewMode} onViewModeChange={handleViewModeChange} fontScale={fontScale} onFontScaleChange={handleFontScaleChange}
        onAdminClick={fifaOnly ? undefined : () => { setTab("history"); setHistoryAdminAutoOpen(true); }}
        session={codaSession} onSignOut={handleSignOut} />
      {error && (
        <div className={`${maxWidthForViewMode(viewMode)} mx-auto px-4 pt-3`}>
          <div className="bg-red-50 border border-red-200 text-red-700 text-sm rounded-lg px-4 py-2 flex justify-between items-center gap-3">
            <span>{error}</span>
            <div className="flex items-center gap-2 shrink-0">
              <button onClick={loadAll} className="text-xs font-semibold text-red-700 border border-red-300 px-2.5 py-1 rounded-md hover:bg-red-100">Retry</button>
              <button onClick={() => setError(null)}><X className="w-4 h-4" /></button>
            </div>
          </div>
        </div>
      )}
      <main className={`${maxWidthForViewMode(viewMode)} mx-auto px-4 py-6`}>
        {tab === "dashboard" && (
          <Dashboard
            coaches={coaches} educators={educators} observations={visibleObservations} courses={courses} drafts={drafts}
            completedTasks={completedTasks} saveCompletedTasks={saveCompletedTasks}
            closedCourseNumbers={closedCourseNumbers} saveClosedCourseNumbers={saveClosedCourseNumbers}
            goNewObs={() => { setEditingObservationId(null); setTab("newObs"); }}
            goHistory={(cid) => { setHistoryCoachId(cid); setTab("history"); }}
            openCompletedTaskFn={(taskId) => { setFocusTaskId(taskId); setTab("tasks"); }}
            onEditDraft={handleEditDraft}
            onSubmitDraft={handleSubmitDraft}
            onViewDraft={(id) => { setReportId(id); setTab("report"); }}
            allDrafts={observations.filter(o => o.status === "draft")}
            cetDrafts={cetAssessments.filter(a => a.status === "draft")}
            onContinueCetDraft={(id) => { setPendingCetDraftId(id); setTab("cetAssessment"); }}
            session={codaSession}
          />
        )}
        {tab === "newObs" && (
          <NewObservation
            coaches={coaches} courses={courses} educators={educators}
            saveCoaches={saveCoaches} saveEducators={saveEducators}
            observations={observations} saveObservations={saveObservations}
            completedTasks={completedTasks}
            key="new-observation"
            existingObservation={editingObservation}
            defaultMemberFederation={initialMemberFederation}
            onSaved={handleObservationSaved}
            onCancel={() => { setEditingObservationId(null); setTab("dashboard"); }}
          />
        )}
        {tab === "tasks" && (
          <CompletedTasksTab
            coaches={coaches} courses={courses} saveCoaches={saveCoaches}
            completedTasks={completedTasks} saveCompletedTasks={saveCompletedTasks}
            onBulkDelete={handleBulkDeleteCompletedTasks}
            observations={observations}
            onViewReport={(id) => { setReportId(id); setTab("report"); }}
            onEditDraft={handleEditDraft}
            closedCourseNumbers={closedCourseNumbers} saveClosedCourseNumbers={saveClosedCourseNumbers}
            closedCourseBlocks={closedCourseBlocks} saveClosedCourseBlocks={saveClosedCourseBlocks}
            newLabelCourses={newLabelCourses} saveNewLabelCourses={saveNewLabelCourses}
            adminSettings={adminSettings} adminLockouts={adminLockouts} recordAdminAttempt={recordAdminAttempt}
            jumpTaskRef={jumpTaskRef} onJumpHandledCb={() => setFocusTaskId(null)}
            session={codaSession}
          />
        )}
        {tab === "cetAssessment" && (
          <CetAssessmentTab
            educators={educators} saveEducators={saveEducators} courses={courses}
            cetAssessments={cetAssessments} saveCetAssessments={saveCetAssessments}
            adminSettings={adminSettings} adminLockouts={adminLockouts} recordAdminAttempt={recordAdminAttempt}
            openDraftId={pendingCetDraftId} onOpenDraftHandled={() => setPendingCetDraftId(null)}
          />
        )}
        {tab === "riskLibrary" && <RiskLibraryTab catalogue={rapaCatalogue || RAPA_DEFAULT_CATALOGUE} session={codaSession} rapaProposals={rapaProposals} saveRapaProposals={saveRapaProposals} />}
        {tab === "rapa" && (
          <RapaTab
            session={codaSession}
            educators={educators}
            adminSettings={adminSettings} adminLockouts={adminLockouts} recordAdminAttempt={recordAdminAttempt}
            rapaAssessments={rapaAssessments} saveRapaAssessments={saveRapaAssessments}
            rapaIncidents={rapaIncidents} saveRapaIncidents={saveRapaIncidents}
            rapaProposals={rapaProposals} saveRapaProposals={saveRapaProposals}
            rapaCatalogue={rapaCatalogue} saveRapaCatalogue={saveRapaCatalogue}
          />
        )}
        {tab === "fifa" && sessionHasFifa(codaSession) && (
          <FifaMentoringTab session={codaSession} />
        )}
        {tab === "logistics" && (
          <div className="space-y-8">
            <div className="flex flex-wrap justify-end gap-2">
              <a href="/CODA_Course_Candidate_Sheet_Template.xlsx" download
                className="flex items-center gap-1.5 text-sm font-semibold text-emerald-700 border border-emerald-300 px-3 py-2 rounded-lg hover:bg-emerald-50">
                <FileText className="w-4 h-4" /> Course Coach Sheet (template)
              </a>
              <a href="/CODA_How_To_Use.pdf" download
                className="flex items-center gap-1.5 text-sm font-semibold text-indigo-600 border border-indigo-200 px-3 py-2 rounded-lg hover:bg-indigo-50">
                <FileText className="w-4 h-4" /> How to Use CODA
              </a>
            </div>
            <CollapsibleSection title="CETs" count={educators.length} sectionKey="cets" expandedSections={expandedLogisticsSections} setExpandedSections={setExpandedLogisticsSections}>
              <div>
                <RemoveAllBar
                  label="Remove All CETs" count={educators.length}
                  onClear={(match) => {
                    if (isMasterAdmin(match)) {
                      saveEducators([]);
                    } else {
                      const scope = match.memberFederations || [];
                      saveEducators(educators.filter(e => !(e.memberFederations || []).some(mf => scope.includes(mf))));
                    }
                  }}
                  warningText={`This deletes all ${educators.length} CET${educators.length === 1 ? "" : "s"} — or, if you're a Federation Admin, only the CETs tagged to your own Member Federation(s). Past observations will remain in History but will no longer show a linked CET profile. This cannot be undone and is restricted to App Admins.`}
                  adminSettings={adminSettings} adminLockouts={adminLockouts} recordAdminAttempt={recordAdminAttempt}
                />
                <CetTab educators={educators} saveEducators={saveEducators} observations={visibleObservations}
                  adminSettings={adminSettings} adminLockouts={adminLockouts} recordAdminAttempt={recordAdminAttempt}
                  goHistoryForCet={(name) => { setHistoryCetFilter(name); setTab("history"); }}
                  session={codaSession} completedTasks={completedTasks} />
              </div>
            </CollapsibleSection>
            <CollapsibleSection title="Course & Workshop Library" count={courses.length} sectionKey="courses" expandedSections={expandedLogisticsSections} setExpandedSections={setExpandedLogisticsSections}>
              <CoursesTab
                courses={courses} saveCourses={saveCourses} adminSettings={adminSettings}
                adminLockouts={adminLockouts} recordAdminAttempt={recordAdminAttempt}
              />
            </CollapsibleSection>
            <CollapsibleSection title="Coaches" count={coaches.length} sectionKey="coaches" expandedSections={expandedLogisticsSections} setExpandedSections={setExpandedLogisticsSections}>
              <div>
                <RemoveAllBar
                  label="Remove All Coaches" count={coaches.length} onClear={() => saveCoaches([])} masterOnly
                  warningText={`This will permanently delete all ${coaches.length} coach${coaches.length === 1 ? "" : "es"}. Past observations will remain in History but will no longer show a linked coach profile. This cannot be undone and is restricted to Full Admins — coach profiles aren't tagged to a Member Federation, so this action can't be safely scoped to a Federation Admin.`}
                  adminSettings={adminSettings} adminLockouts={adminLockouts} recordAdminAttempt={recordAdminAttempt}
                />
                <CoachesTab
                  coaches={coaches} observations={visibleObservations}
                  saveCoaches={saveCoaches}
                  allObservations={observations} saveObservations={saveObservations}
                  completedTasks={completedTasks} saveCompletedTasks={saveCompletedTasks}
                  adminSettings={adminSettings} adminLockouts={adminLockouts} recordAdminAttempt={recordAdminAttempt}
                  goHistory={(cid) => { setHistoryCoachId(cid); setTab("history"); }}
                />
              </div>
            </CollapsibleSection>
          </div>
        )}
        {tab === "report" && reportId && (
          <ReportView
            observations={observations}
            reportId={reportId}
            coaches={coaches}
            onBack={() => setTab("dashboard")}
            onEditDraft={handleEditDraft}
            onSubmitDraft={handleSubmitDraft}
          />
        )}
        {tab === "history" && (
          <HistoryTab
            coaches={coaches} educators={educators} observations={visibleObservations}
            completedTasks={completedTasks}
            coachId={historyCoachId} setCoachId={setHistoryCoachId}
            cetFilter={historyCetFilter} setCetFilter={setHistoryCetFilter}
            onView={(id) => { setReportId(id); setTab("report"); }}
            onClearHistory={(mfScope) => saveObservations(observations.filter(o =>
              o.status === "draft" || (mfScope && !mfScope.includes(o.memberFederation))
            ))}
            onDeleteObservation={handleDeleteObservation}
            onDataRestored={reloadCollectionsQuietly}
            adminSettings={adminSettings}
            saveAdminSettings={saveAdminSettings}
            closedCourseNumbers={closedCourseNumbers}
            adminLockouts={adminLockouts} recordAdminAttempt={recordAdminAttempt}
            autoOpenAdmin={historyAdminAutoOpen} onAutoOpenHandled={() => setHistoryAdminAutoOpen(false)}
            session={codaSession}
          />
        )}
      </main>
    </div>
  );
}

// CET course grants are kept server-side (/api/admin/cet-access), not on the CET record.
async function fetchCetGrant(cetId) {
  try {
    const res = await fetch("/api/admin/cet-access?cetId=" + encodeURIComponent(cetId), { credentials: "same-origin", cache: "no-store" });
    const j = await res.json();
    return { assignedCourseNumbers: (j.grant && j.grant.assignedCourseNumbers) || [], coordinatorMfs: (j.grant && j.grant.coordinatorMfs) || [] };
  } catch (e) { return { assignedCourseNumbers: [], coordinatorMfs: [] }; }
}
async function postCetAccess(creds, payload) {
  const res = await fetch("/api/admin/cet-access", {
    method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: creds.name, pin: creds.pin, ...payload }),
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(j.error || "Could not save course access.");
  return j.grants || {};
}

// Turns what the server says about the signed-in person into the session shape the app uses.
function sessionFromServer(m) {
  if (m.kind === "cet") return { kind: "cet", cetId: m.cetId, name: m.name, assignedCourseNumbers: m.assignedCourseNumbers || [], coordinatorMfs: m.coordinatorMfs || [] };
  return {
    kind: "admin", tier: adminTier(m), name: m.name,
    memberFederations: m.memberFederations || [],
    memberFederation: m.memberFederation || "",
    assignedCourseNumbers: m.assignedCourseNumbers || [],
    coordinatorMfs: m.coordinatorMfs || [],
    fifaMentoring: m.fifaMentoring === true,
    weakPin: m.weakPin === true,
  };
}

function SignInGate({ educators, adminSettings, adminLockouts, recordAdminAttempt, onSignedIn }) {
  const [mode, setMode] = useState(""); // "" | "cet" | "admin"
  const [cetId, setCetId] = useState("");
  const [adminName, setAdminName] = useState("");
  const [adminPin, setAdminPin] = useState("");
  const [recovery, setRecovery] = useState(false); // emergency sign-in with the long recovery passphrase
  const [error, setError] = useState("");

  const [cetPin, setCetPin] = useState("");
  async function signInAsCet() {
    const cet = educators.find(e => e.id === cetId);
    if (!cet) { setError("Select your name to continue."); return; }
    if (!/^\d{6}$/.test(cetPin)) { setError("Enter your 6-digit PIN."); return; }
    try {
      const res = await fetch("/api/auth/session", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ type: "cet", cetId: cet.id, pin: cetPin }) });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) { setError(j.error || "Incorrect name or PIN."); return; }
      onSignedIn(sessionFromServer(j.session));
    } catch { setError("Could not reach the server — check your connection and try again."); }
  }

  async function signInAsAdmin() {
    setError("");
    let match = null;
    try {
      const res = await fetch("/api/auth/session", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ type: "admin", name: adminName.trim(), pin: adminPin }) });
      const j = await res.json().catch(() => ({}));
      if (!res.ok || !j.admin) { setError(j.error || "Incorrect admin name or PIN."); return; }
      match = j.admin;
    } catch { setError("Could not reach the server — check your connection and try again."); return; }
    onSignedIn(sessionFromServer({ kind: "admin", ...match }));
    if (match.role === "master" || match.role === "fifa" || match.fifaMentoring === true) {
      // Best effort: opens the FIFA CE session so there is no second PIN prompt.
      try {
        fetch("/api/fifa/login", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: match.name, pin: adminPin }) }).catch(() => {});
      } catch {}
    }
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-slate-50 p-4">
      <div className="w-full max-w-sm bg-white rounded-2xl border border-slate-200 shadow-lg p-6 space-y-4">
        <div className="text-center">
          <h1 className="text-xl font-bold text-slate-900">Welcome to CODA</h1>
          <p className="text-sm text-slate-500 mt-1">Sign in to continue</p>
        </div>

        {!mode && (
          <div className="space-y-2">
            <button onClick={() => { setMode("cet"); setError(""); }} className="w-full bg-slate-900 text-white text-sm font-semibold px-4 py-3 rounded-lg hover:bg-slate-800">
              I'm a CET
            </button>
            <button onClick={() => { setMode("admin"); setError(""); }} className="w-full border border-slate-300 text-slate-700 text-sm font-semibold px-4 py-3 rounded-lg hover:bg-slate-50">
              I'm an Admin
            </button>
          </div>
        )}

        {mode === "cet" && (
          <div className="space-y-3">
            <div>
              <label className="text-xs font-medium text-slate-500 mb-1.5 block">Your name</label>
              <select value={cetId} onChange={e => setCetId(e.target.value)} className="w-full border border-slate-300 rounded-lg px-3 py-2.5 text-sm bg-white">
                <option value="">Select your name...</option>
                {[...educators].sort((a, b) => a.name.localeCompare(b.name)).map(c => <option key={c.id} value={c.id}>{cetLabel(c.name)}</option>)}
              </select>
            </div>
            <div>
              <label className="text-xs font-medium text-slate-500 mb-1.5 block">PIN</label>
              <input type="password" inputMode="numeric" maxLength={6} value={cetPin}
                onChange={e => { setCetPin(e.target.value.replace(/\D/g, "").slice(0, 6)); setError(""); }}
                onKeyDown={e => { if (e.key === "Enter") signInAsCet(); }}
                className="w-full border border-slate-300 rounded-lg px-3 py-2.5 text-sm text-center tracking-widest" />
            </div>
            {error && <p className="text-xs text-red-600">{error}</p>}
            <div className="flex gap-2">
              <button onClick={signInAsCet} className="flex-1 bg-slate-900 text-white text-sm font-semibold px-4 py-2.5 rounded-lg hover:bg-slate-800">Continue</button>
              <button onClick={() => { setMode(""); setError(""); }} className="text-sm text-slate-500 px-3">Back</button>
            </div>
          </div>
        )}

        {mode === "admin" && (
          <div className="space-y-3">
            <div>
              <label className="text-xs font-medium text-slate-500 mb-1.5 block">Admin name</label>
              <input autoFocus value={adminName} onChange={e => { setAdminName(e.target.value); setError(""); }} className="w-full border border-slate-300 rounded-lg px-3 py-2.5 text-sm" />
            </div>
            <div>
              <label className="text-xs font-medium text-slate-500 mb-1.5 block">{recovery ? "Recovery passphrase" : "PIN"}</label>
              {recovery ? (
                <input type="password" autoComplete="off" maxLength={64} value={adminPin}
                  onChange={e => { setAdminPin(e.target.value.replace(/\s/g, "").slice(0, 64)); setError(""); }}
                  onKeyDown={e => { if (e.key === "Enter") signInAsAdmin(); }}
                  className="w-full border border-slate-300 rounded-lg px-3 py-2.5 text-sm" />
              ) : (
                <input type="password" inputMode="numeric" maxLength={6} value={adminPin}
                  onChange={e => { setAdminPin(e.target.value.replace(/\D/g, "").slice(0, 6)); setError(""); }}
                  onKeyDown={e => { if (e.key === "Enter") signInAsAdmin(); }}
                  className="w-full border border-slate-300 rounded-lg px-3 py-2.5 text-sm text-center tracking-widest" />
              )}
              <button type="button" onClick={() => { setRecovery(r => !r); setAdminPin(""); setError(""); }} className="mt-1.5 text-[11px] text-slate-400 hover:text-slate-600 underline">{recovery ? "Use my 6-digit PIN" : "Recovery sign-in"}</button>
            </div>
            {error && <p className="text-xs text-red-600">{error}</p>}
            <div className="flex gap-2">
              <button onClick={signInAsAdmin} className="flex-1 bg-slate-900 text-white text-sm font-semibold px-4 py-2.5 rounded-lg hover:bg-slate-800">Sign In</button>
              <button onClick={() => { setMode(""); setError(""); }} className="text-sm text-slate-500 px-3">Back</button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function Header({ tab, setTab, viewMode, onViewModeChange, fontScale, onFontScaleChange, onAdminClick, session, onSignOut }) {
  const items = [
    { id: "dashboard", label: "Dashboard", icon: TrendingUp },
    { id: "newObs", label: "New Obs.", fullLabel: "New Observation", icon: ClipboardList },
    { id: "tasks", label: "Coaches Progress", icon: ListChecks },
    { id: "logistics", label: "Logistics", icon: Settings },
    { id: "history", label: "History", icon: FileText },
    { id: "cetAssessment", label: "CET Obs.", fullLabel: "CET Observation", icon: Award },
    { id: "rapa", label: "RAPA", icon: ShieldAlert },
    { id: "riskLibrary", label: "Risk Library", icon: Search },
  ];
  const fifaItem = { id: "fifa", label: "FIFA CE", icon: BookOpen };
  const visibleItems = sessionIsFifaOnly(session) ? [fifaItem] : (sessionHasFifa(session) ? [...items, fifaItem] : items);
  return (
    <header className="bg-white border-b border-slate-200 sticky top-0 z-10">
      <div className={`${maxWidthForViewMode(viewMode)} mx-auto px-4`}>
        <div className="flex items-center justify-between py-3">
          <a href="/" className="flex items-center gap-2 hover:opacity-75 transition-opacity" title="Back to CODA home">
            <div className="w-8 h-8 rounded-lg bg-slate-900 flex items-center justify-center">
              <Award className="w-5 h-5 text-white" />
            </div>
            <div>
              <h1 className="font-bold text-slate-900 text-sm leading-tight">Coach Session Observation</h1>
              <p className="text-xs text-slate-500 leading-tight">Coach Observation Development App</p>
            </div>
          </a>
          {onViewModeChange && (
            <div className="flex items-center gap-0.5 bg-slate-100 rounded-lg p-0.5">
              {VIEW_MODES.map(v => {
                const Icon = v.Icon;
                const active = viewMode === v.id;
                return (
                  <button
                    key={v.id}
                    onClick={() => onViewModeChange(v.id)}
                    title={v.label}
                    className={`flex items-center gap-1 px-2 py-1.5 rounded-md text-xs font-medium transition-colors ${
                      active ? "bg-white text-slate-900 shadow-sm" : "text-slate-500 hover:text-slate-600"
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">{v.label}</span>
                  </button>
                );
              })}
            </div>
          )}
          {onFontScaleChange && (
            <div className="flex items-center gap-0.5 bg-slate-100 rounded-lg p-0.5 ml-1.5">
              {[
                { id: "normal", label: "A" },
                { id: "large", label: "A+" },
                { id: "xlarge", label: "A++" },
              ].map(s => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => onFontScaleChange(s.id)}
                  title="Text size"
                  className={`px-2 py-1.5 rounded-md text-xs font-semibold transition-colors ${
                    fontScale === s.id ? "bg-white text-slate-900 shadow-sm" : "text-slate-500 hover:text-slate-600"
                  }`}
                >
                  {s.label}
                </button>
              ))}
            </div>
          )}
          {session && (
            <div className="flex items-center gap-1.5 ml-2 text-xs text-slate-500 shrink-0">
              <span className="hidden sm:inline">
                {session.kind === "cet" ? session.name : `${session.name} · ${{ master: "Full Admin", lead: "MF Admin (TD/CEM)", coordinator: "MF Coordinator", course: "Course Admin", fifa: "FIFA CE" }[session.tier] || "Admin"}`}
              </span>
              <button onClick={onSignOut} className="font-semibold text-slate-500 hover:text-slate-600">Sign Out</button>
            </div>
          )}
        </div>
        {session && session.kind === "admin" && session.weakPin && (
          <div className="mb-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">
            <b>Your admin PIN is only 4 digits.</b> Please change it to 6 digits: open <b>Admin</b>, unlock with your current PIN, then use <b>Change Your PIN</b>. After you change it and sign in again, this notice goes away.
          </div>
        )}
        <nav className="pb-2 -mb-px">
          <div className="flex items-center flex-wrap gap-x-0.5 min-w-0">
          {visibleItems.map(it => {
            const Icon = it.icon;
            const active = tab === it.id || (tab === "report" && it.id === "history");
            return (
              <Fragment key={it.id}>
                {/* Divider: CET Observation and RAPA are a separate operational area from the course tabs */}
                {(it.id === "cetAssessment" || it.id === "fifa") && !sessionIsFifaOnly(session) && <span aria-hidden="true" className="self-center h-6 w-0.5 bg-slate-500 mx-1 shrink-0" />}
                <button
                  onClick={() => setTab(it.id)}
                  title={it.fullLabel || it.label}
                  className={`flex items-center gap-1 px-2 py-2 text-sm font-medium rounded-t-lg whitespace-nowrap border-b-2 transition-colors ${
                    active ? "border-slate-900 text-slate-900" : "border-transparent text-slate-500 hover:text-slate-600"
                  }`}
                >
                  <Icon className="w-4 h-4" />
                  {it.label}
                </button>
              </Fragment>
            );
          })}
          </div>
          {onAdminClick && (
            <div className="flex justify-end mt-1">
              <button
                onClick={onAdminClick}
                className="flex items-center gap-1 px-2 py-1 text-xs font-semibold text-blue-700 border border-blue-500 rounded-md whitespace-nowrap hover:bg-blue-50 transition-colors shrink-0"
              >
                <Lock className="w-3 h-3" /> Admin
              </button>
            </div>
          )}
        </nav>
      </div>
    </header>
  );
}

// Share card: QR code + email/copy buttons pointing at this deployment's /app.
function ShareCodaCard() {
  const [link, setLink] = useState("");
  const [qr, setQr] = useState("");
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    const url = `${window.location.origin}/app`;
    setLink(url);
    QRCode.toDataURL(url, { margin: 1, width: 320, color: { dark: "#004890", light: "#ffffff" } })
      .then(setQr).catch(() => setQr(""));
  }, []);
  const mailto = `mailto:?subject=${encodeURIComponent("CODA - Coach Observation Development App")}&body=${encodeURIComponent(
    `Hi,\n\nHere is the link to CODA:\n${link}\n\nSign in with your name and PIN.\n\nKind regards`)}`;
  function copyLink() {
    try { navigator.clipboard.writeText(link); } catch (e) { /* clipboard unavailable */ }
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }
  if (!link) return null;
  return (
    <div className="bg-white rounded-xl border border-slate-200 p-4 flex flex-wrap items-center gap-4">
      {qr && <img src={qr} alt="QR code linking to CODA" className="w-28 h-28 shrink-0 rounded-lg border border-slate-100" />}
      <div className="flex-1 min-w-[200px] space-y-2">
        <p className="text-sm font-semibold text-slate-800">Share CODA with CETs</p>
        <p className="text-xs text-slate-500 break-all">{link}</p>
        <div className="flex flex-wrap gap-2">
          <a href={mailto} className="text-xs font-semibold text-white px-3 py-1.5 rounded-lg" style={{ backgroundColor: "#004890" }}>Share by email</a>
          <button type="button" onClick={copyLink} className="text-xs font-semibold text-slate-700 border border-slate-300 px-3 py-1.5 rounded-lg hover:bg-slate-50">
            {copied ? "Copied" : "Copy link"}
          </button>
        </div>
      </div>
    </div>
  );
}

function Dashboard({ coaches, educators, observations, courses, drafts, allDrafts = [], completedTasks, saveCompletedTasks, closedCourseNumbers, saveClosedCourseNumbers, goNewObs, goHistory, openCompletedTaskFn, onEditDraft, onSubmitDraft, onViewDraft, cetDrafts = [], onContinueCetDraft, session }) {
  const [draftsExpanded, setDraftsExpanded] = useState(false);
  const [draftsSortMode, setDraftsSortMode] = useState("name");
  useEffect(() => {
    if (!session?.name) return;
    kvGet(`draftsSortMode:${session.name}`).then(v => { if (v === "name" || v === "date" || v === "cet") setDraftsSortMode(v); });
  }, [session?.name]);
  const [recentObsExpanded, setRecentObsExpanded] = useState(false);
  // Recent Observations is now a rolling 4-day window rather than a fixed
  // top-N list, so the count on the heading reflects genuinely recent
  // activity rather than an arbitrary cap.
  const RECENT_OBSERVATIONS_WINDOW_MS = 4 * 24 * 60 * 60 * 1000;
  const coachSummaries = Object.values(
    observations.reduce((acc, o) => {
      if (!acc[o.coachId]) {
        acc[o.coachId] = { coachId: o.coachId, coachName: o.coachName, count: 0, lastDate: o.date };
      }
      acc[o.coachId].count += 1;
      if (new Date(o.date) > new Date(acc[o.coachId].lastDate)) acc[o.coachId].lastDate = o.date;
      return acc;
    }, {})
  )
    .filter(c => Date.now() - new Date(c.lastDate).getTime() <= RECENT_OBSERVATIONS_WINDOW_MS)
    .sort((a, b) => new Date(b.lastDate) - new Date(a.lastDate));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-slate-900">Welcome back</h2>
          <p className="text-sm text-slate-500">Shared workspace for all Coach Educators</p>
        </div>
        <button onClick={goNewObs} className="flex items-center gap-2 bg-slate-900 text-white px-4 py-2.5 rounded-lg text-sm font-semibold hover:bg-slate-800 transition-colors">
          <Plus className="w-4 h-4" /> New Observation
        </button>
      </div>

      {(courses.length === 0 || coaches.length === 0 || educators.length === 0) && (
        <div className="bg-amber-50 border border-amber-300 rounded-xl p-4 space-y-2">
          <div className="flex items-start gap-3">
            <AlertCircle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold text-amber-900 text-sm">Some data appears to be missing</p>
              <p className="text-xs text-amber-700 mt-0.5">This usually happens the first time you open the published link, or after a storage reset. Upload your backup files to restore everything.</p>
            </div>
          </div>
          <div className="pl-8 flex flex-wrap gap-2 text-xs font-semibold">
            {courses.length === 0 && (
              <span className="bg-amber-100 text-amber-800 border border-amber-300 px-2.5 py-1 rounded-full">⚠ Course Library is empty — go to Course Library → Bulk Upload</span>
            )}
            {coaches.length === 0 && (
              <span className="bg-amber-100 text-amber-800 border border-amber-300 px-2.5 py-1 rounded-full">⚠ No coaches found — go to Coaches &amp; CETs → Bulk Upload</span>
            )}
            {educators.length === 0 && (
              <span className="bg-amber-100 text-amber-800 border border-amber-300 px-2.5 py-1 rounded-full">⚠ No CETs found — go to Coaches &amp; CETs → Bulk Upload</span>
            )}
          </div>
        </div>
      )}

      <div className="grid grid-cols-3 gap-4">
        <StatCard label="Coaches Tracked" value={coaches.length} icon={Users} />
        <StatCard label="Observations Logged" value={observations.length} icon={ClipboardList} />
        <StatCard label="Courses in Library" value={courses.length} icon={BookOpen} />
      </div>

      <ShareCodaCard />

      {((drafts ? drafts.length : 0) + cetDrafts.length) > 0 && (
        <div className="bg-white rounded-xl border border-amber-200 overflow-hidden">
          <button onClick={() => setDraftsExpanded(v => !v)} type="button"
            className="w-full flex items-center gap-2 text-left px-5 py-3 border-b border-amber-100 bg-amber-50 hover:bg-amber-100 transition-colors">
            <ChevronRight className={`w-4 h-4 text-amber-500 transition-transform shrink-0 ${draftsExpanded ? "rotate-90" : ""}`} />
            <h3 className="font-semibold text-amber-800 text-sm flex items-center gap-1.5 flex-1"><Clock className="w-4 h-4" /> Drafts</h3>
            <span className="text-xs font-semibold text-amber-700">{(drafts ? drafts.length : 0) + cetDrafts.length}</span>
            <p className="text-xs text-amber-600 hidden sm:block">Saved but not yet submitted</p>
          </button>
          {draftsExpanded && (
          <>
          <div className="px-5 py-2 flex items-center gap-2 text-xs bg-slate-50 border-b border-slate-100">
            <span className="text-slate-500 font-medium">Sort:</span>
            <button onClick={() => { setDraftsSortMode("name"); if (session?.name) kvSet(`draftsSortMode:${session.name}`, "name"); }} className={`px-2 py-0.5 rounded-full border transition-colors ${draftsSortMode === "name" ? "bg-amber-100 border-amber-300 text-amber-700 font-semibold" : "border-slate-200 text-slate-500 hover:text-slate-600"}`}>A–Z</button>
            <button onClick={() => { setDraftsSortMode("date"); if (session?.name) kvSet(`draftsSortMode:${session.name}`, "date"); }} className={`px-2 py-0.5 rounded-full border transition-colors ${draftsSortMode === "date" ? "bg-amber-100 border-amber-300 text-amber-700 font-semibold" : "border-slate-200 text-slate-500 hover:text-slate-600"}`}>Date</button>
            <button onClick={() => { setDraftsSortMode("cet"); if (session?.name) kvSet(`draftsSortMode:${session.name}`, "cet"); }} className={`px-2 py-0.5 rounded-full border transition-colors ${draftsSortMode === "cet" ? "bg-amber-100 border-amber-300 text-amber-700 font-semibold" : "border-slate-200 text-slate-500 hover:text-slate-600"}`}>CET</button>
          </div>
          <div className="divide-y divide-slate-100">
            {[...drafts].sort((a, b) => draftsSortMode === "date"
              ? new Date(b.date) - new Date(a.date)
              : draftsSortMode === "cet"
              ? (a.coachEducatorName || "No CET set").localeCompare(b.coachEducatorName || "No CET set")
              : (a.coachName || "Unnamed coach").localeCompare(b.coachName || "Unnamed coach")).map(d => (
              <div key={d.id} className="px-5 py-3 flex items-center justify-between gap-3">
                <div onClick={() => onViewDraft(d.id)} className="cursor-pointer flex-1 min-w-0">
                  <p className="text-sm font-medium text-slate-800 truncate">{d.coachName || "Unnamed coach"}</p>
                  <p className="text-xs text-slate-500 truncate">
                    {d.sessionType === "formal" ? `Formal · ${d.formalCourseName || "Course"}` : "Informal"} · {new Date(d.date).toLocaleDateString("en-GB")} · {d.coachEducatorName ? <CetName name={d.coachEducatorName} /> : "No CET set"}
                  </p>
                  {(() => {
                    // A shared session's second coach is saved as its own draft, listed under the first coach.
                    const partner = d.sharedWithCoachId && !d.sharedSecond
                      ? (allDrafts || []).find(p => p.sharedSecond && p.sharedSessionId === d.sharedSessionId && p.coachId === d.sharedWithCoachId)
                      : null;
                    const chip = (rec, label) => {
                      const sc = draftScore(rec);
                      return (
                        <span key={rec.id} className={`inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-full border ${sc.scored ? "bg-amber-50 border-amber-200 text-amber-800" : "bg-slate-50 border-slate-200 text-slate-400"}`}
                          title={`${sc.scored} of ${sc.of} areas scored so far`}>
                          {label}{sc.scored ? `Score ${sc.total} / ${MAX_TOTAL_SCORE}` : "No scores yet"}
                          {sc.scored > 0 && sc.scored < sc.of && <span className="font-normal opacity-70">· {sc.scored}/{sc.of} areas</span>}
                        </span>
                      );
                    };
                    return (
                      <div className="flex flex-wrap gap-1.5 mt-1">
                        {chip(d, partner ? `${(d.coachName || "Coach").split(" ")[0]}: ` : "")}
                        {partner && chip(partner, `${(partner.coachName || "Coach").split(" ")[0]}: `)}
                      </div>
                    );
                  })()}
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button onClick={() => onEditDraft(d)} className="flex items-center gap-1 text-xs font-semibold text-amber-700 border border-amber-300 px-2.5 py-1.5 rounded-lg hover:bg-amber-50">
                    <Pencil className="w-3 h-3" /> Continue
                  </button>
                  <button onClick={() => onSubmitDraft(d.id)} className="flex items-center gap-1 text-xs font-semibold text-emerald-700 border border-emerald-300 px-2.5 py-1.5 rounded-lg hover:bg-emerald-50">
                    <Check className="w-3 h-3" /> Submit
                  </button>
                </div>
              </div>
            ))}
            {cetDrafts.map(d => (
              <div key={d.id} className="px-5 py-3 flex items-center justify-between gap-3 bg-sky-50">
                <div onClick={() => onContinueCetDraft && onContinueCetDraft(d.id)} className="cursor-pointer flex-1 min-w-0">
                  <p className="text-sm font-medium text-slate-800 truncate">
                    <span className="text-[10px] font-bold text-sky-800 bg-sky-200 px-1.5 py-0.5 rounded-full mr-1.5 align-middle">CET OBSERVATION</span>
                    {d.cetName ? <CetName name={d.cetName} /> : "No CET set"}
                  </p>
                  <p className="text-xs text-slate-500 truncate">{d.courseTitle || "No course"}{d.date ? ` · ${new Date(d.date).toLocaleDateString("en-GB")}` : ""}</p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button onClick={() => onContinueCetDraft && onContinueCetDraft(d.id)} className="flex items-center gap-1 text-xs font-semibold text-sky-800 border border-sky-300 px-2.5 py-1.5 rounded-lg hover:bg-sky-100">
                    <Pencil className="w-3 h-3" /> Continue
                  </button>
                </div>
              </div>
            ))}
          </div>
          </>
          )}
        </div>
      )}

      <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
          <button onClick={() => setRecentObsExpanded(v => !v)} type="button"
            className="w-full flex items-center gap-2 text-left px-5 py-3 border-b border-slate-100 hover:bg-slate-50 transition-colors">
            <ChevronRight className={`w-4 h-4 text-slate-500 transition-transform shrink-0 ${recentObsExpanded ? "rotate-90" : ""}`} />
            <h3 className="font-semibold text-slate-800 text-sm flex-1">Recent Observations</h3>
            <span className="text-xs text-slate-500">{coachSummaries.length}</span>
          </button>
        {recentObsExpanded && (
        coachSummaries.length === 0 ? (
          <div className="p-8 text-center text-slate-500 text-sm">No observations in the last 4 days.</div>
        ) : (
          <div className="divide-y divide-slate-100">
            {coachSummaries.map(c => (
              <div key={c.coachId} onClick={() => goHistory(c.coachId)} className="px-5 py-3 flex items-center justify-between hover:bg-slate-50 cursor-pointer transition-colors">
                <div>
                  <p className="text-sm font-medium text-slate-800">{c.coachName}</p>
                  <p className="text-xs text-slate-500">Last observed {new Date(c.lastDate).toLocaleDateString("en-GB")}</p>
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-xs font-medium bg-slate-100 text-slate-600 px-2 py-1 rounded-full">{c.count} session{c.count === 1 ? "" : "s"} observed</span>
                  <ChevronRight className="w-4 h-4 text-slate-300" />
                </div>
              </div>
            ))}
          </div>
        ))}
      </div>

      <CourseTrackingSections
        coaches={coaches} completedTasks={completedTasks} saveCompletedTasks={saveCompletedTasks}
        closedCourseNumbers={closedCourseNumbers} saveClosedCourseNumbers={saveClosedCourseNumbers}
        goHistory={goHistory} openCompletedTaskFn={openCompletedTaskFn} session={session}
        observations={[...(observations || []), ...(drafts || [])]} onViewReport={onViewDraft} onEditDraft={onEditDraft}
      />
    </div>
  );
}

function CourseTrackingSections({ coaches, completedTasks, saveCompletedTasks, closedCourseNumbers, saveClosedCourseNumbers, goHistory, openCompletedTaskFn, session, observations, onViewReport, onEditDraft }) {
  const [expandedCourse, setExpandedCourse] = useState(null);
  const [completedCoursesExpanded, setCompletedCoursesExpanded] = useState(false);
  const [expandedIncompleteCourse, setExpandedIncompleteCourse] = useState(null);
  const [expandedOpenCourse, setExpandedOpenCourse] = useState(null);
  const [expandedOpenMfs, setExpandedOpenMfs] = useState(() => new Set());
  const [groupDaysInputs, setGroupDaysInputs] = useState({});
  const [individualDaysInputs, setIndividualDaysInputs] = useState({});
  const [groupOnlineInputs, setGroupOnlineInputs] = useState({});
  const [individualOnlineInputs, setIndividualOnlineInputs] = useState({});
  // Display-only visibility scoping — completedTasks/saveCompletedTasks
  // above stay the full, unfiltered arrays, so saving a change never
  // accidentally drops records outside the signed-in admin's own scope.
  const allGroups = groupCoursesByNumber(completedTasks);
  const groups = allGroups.filter(g => sessionCanSeeRecord(session, g.courseNumber, dominantMfForGroup(g)));
  const openGroups = groups.filter(g => !closedCourseNumbers.includes(g.courseNumber)).sort(courseNumericSort);
  const completedGroups = groups.filter(g => closedCourseNumbers.includes(g.courseNumber)).sort(courseNumericSort);

  // Bucket the flat open-course groups under whichever Member Federation
  // most of that course's records are tagged to, mirroring how Completed
  // Tasks nests courses under an MF header.
  function groupOpenCoursesByMf(list) {
    const byMf = {};
    list.forEach(g => {
      const counts = {};
      g.records.forEach(t => { const k = t.memberFederation || ""; counts[k] = (counts[k] || 0) + 1; });
      const mfKey = Object.entries(counts).sort((a, b) => b[1] - a[1])[0]?.[0] || "";
      if (!byMf[mfKey]) byMf[mfKey] = [];
      byMf[mfKey].push(g);
    });
    return Object.entries(byMf).sort((a, b) => {
      const la = MEMBER_FEDERATIONS.find(m => m.key === a[0])?.label || a[0] || "zzz";
      const lb = MEMBER_FEDERATIONS.find(m => m.key === b[0])?.label || b[0] || "zzz";
      return la.localeCompare(lb);
    });
  }
  const openGroupsByMf = groupOpenCoursesByMf(openGroups);

  function maxDaysFor(courseTitle) {
    if (isCDiploma(courseTitle)) return 4;
    if (isADiploma(courseTitle)) return 12;
    return 9;
  }

  function daysFromPercent(pct, maxDays) {
    return Math.round((pct / 100) * maxDays);
  }

  function applyGroupAttendance(group) {
    const maxDays = maxDaysFor(group.courseTitle);
    const raw = groupDaysInputs[group.courseNumber];
    if (raw === undefined || raw === "") return;
    const days = Math.max(0, Math.min(maxDays, Number(raw)));
    if (isNaN(days)) return;
    const pct = Math.round((days / maxDays) * 100);
    const idsInGroup = new Set(group.records.map(r => r.id));
    saveCompletedTasks(completedTasks.map(t => idsInGroup.has(t.id) ? { ...t, attendancePercent: pct, updatedAt: new Date().toISOString() } : t));
  }

  function applyIndividualAttendance(task) {
    const maxDays = maxDaysFor(task.courseTitle);
    const raw = individualDaysInputs[task.id];
    if (raw === undefined || raw === "") return;
    const days = Math.max(0, Math.min(maxDays, Number(raw)));
    if (isNaN(days)) return;
    const pct = Math.round((days / maxDays) * 100);
    saveCompletedTasks(completedTasks.map(t => t.id === task.id ? { ...t, attendancePercent: pct, updatedAt: new Date().toISOString() } : t));
  }

  function applyGroupOnlineModules(group) {
    const raw = groupOnlineInputs[group.courseNumber];
    if (raw === undefined || raw === "") return;
    const pct = Math.max(0, Math.min(100, Math.round(Number(raw))));
    if (isNaN(pct)) return;
    const idsInGroup = new Set(group.records.map(r => r.id));
    saveCompletedTasks(completedTasks.map(t => idsInGroup.has(t.id) ? { ...t, onlineModulesPercent: pct, updatedAt: new Date().toISOString() } : t));
  }

  // Group tick for Formative Assessment: ticks every coach in the course, or clears
  // them all when they are all already ticked.
  function toggleGroupFormative(group) {
    const allDone = group.records.every(r => r.formativeAssessmentDone);
    const idsInGroup = new Set(group.records.map(r => r.id));
    saveCompletedTasks(completedTasks.map(t => idsInGroup.has(t.id) ? { ...t, formativeAssessmentDone: !allDone, updatedAt: new Date().toISOString() } : t));
  }

  function applyIndividualOnlineModules(task) {
    const raw = individualOnlineInputs[task.id];
    if (raw === undefined || raw === "") return;
    const pct = Math.max(0, Math.min(100, Math.round(Number(raw))));
    if (isNaN(pct)) return;
    saveCompletedTasks(completedTasks.map(t => t.id === task.id ? { ...t, onlineModulesPercent: pct, updatedAt: new Date().toISOString() } : t));
  }

  function closeCourse(courseNumber) {
    reportActivity("Closed course", String(courseNumber));
    saveClosedCourseNumbers([...closedCourseNumbers, courseNumber]);
  }

  function reopenCourse(courseNumber) {
    reportActivity("Reopened course", String(courseNumber));
    saveClosedCourseNumbers(closedCourseNumbers.filter(n => n !== courseNumber));
  }

  function coachTopicsFor(coachId) {
    return coaches.find(c => c.id === coachId)?.topics;
  }

  // Lets an outstanding checklist item be ticked directly from the
  // Outstanding Coaches list — writes to the exact same completedTasks
  // record Coaches Progress reads, so both views stay in sync.
  function toggleOutstandingItem(task, label) {
    const updated = applyCourseworkToggle(task, label, coachTopicsFor(task.coachId));
    saveCompletedTasks(completedTasks.map(t => t.id === task.id ? updated : t));
  }

  const incompleteEntries = completedGroups.flatMap(g =>
    g.records
      .filter(t => !isCoachFullyComplete(t, coachTopicsFor(t.coachId)))
      .map(t => {
        const { done, total } = courseworkProgress(t, coachTopicsFor(t.coachId));
        return { ...t, courseNumber: g.courseNumber, done, total };
      })
  );
  const incompleteByCourse = (() => {
    const map = {};
    incompleteEntries.forEach(t => {
      if (!map[t.courseNumber]) map[t.courseNumber] = { courseNumber: t.courseNumber, courseTitle: t.courseTitle, entries: [] };
      map[t.courseNumber].entries.push(t);
    });
    Object.values(map).forEach(g => {
      g.entries.sort((a, b) => (a.coachName || "").localeCompare(b.coachName || ""));
      const mfCounts = {};
      g.entries.forEach(t => { const k = t.memberFederation || ""; mfCounts[k] = (mfCounts[k] || 0) + 1; });
      g.memberFederation = Object.entries(mfCounts).sort((a, b) => b[1] - a[1])[0]?.[0] || "";
    });
    return Object.values(map).sort(courseNumericSort);
  })();

  return (
    <div className="space-y-6">
      <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
        <div className="px-5 py-3 border-b border-slate-100">
          <h3 className="font-semibold text-slate-800 text-sm">Open Courses</h3>
        </div>
        {openGroups.length === 0 ? (
          <div className="p-6 text-center text-slate-500 text-sm">No open courses yet — these appear once a Coaches Progress record has a Course Number / Name set.</div>
        ) : (
          <div className="divide-y divide-slate-100">
            {openGroupsByMf.map(([mfKey, groupsForMf]) => {
              const mfLabel = MEMBER_FEDERATIONS.find(m => m.key === mfKey)?.label || mfKey || "No Member Federation";
              const mfExpanded = expandedOpenMfs.has(mfKey);
              return (
                <div key={mfKey || "none"}>
                  <button onClick={() => setExpandedOpenMfs(prev => {
                      const next = new Set(prev);
                      if (next.has(mfKey)) next.delete(mfKey); else next.add(mfKey);
                      return next;
                    })} type="button"
                    style={{ borderLeftColor: memberFederationColor(mfKey) }}
                    className="w-full flex items-center gap-2 text-left px-5 py-2.5 bg-slate-50 hover:bg-slate-100 transition-colors border-l-4">
                    <ChevronRight className={`w-4 h-4 text-slate-500 transition-transform shrink-0 ${mfExpanded ? "rotate-90" : ""}`} />
                    <div className="w-6 h-6 rounded-md bg-white border-2 flex items-center justify-center shrink-0 overflow-hidden" style={{ borderColor: memberFederationColor(mfKey) }}>
                      <img src={memberFederationLogo(mfKey)} alt="" className="max-w-full max-h-full object-contain" />
                    </div>
                    <p className="text-sm font-semibold text-slate-700 flex-1">{mfLabel}</p>
                    <span className="text-xs font-semibold" style={{ color: memberFederationTextColor(mfKey) }}>{groupsForMf.length} course{groupsForMf.length === 1 ? "" : "s"}</span>
                  </button>
                  {mfExpanded && (
                    <div className="divide-y divide-slate-100">
                      {groupsForMf.map(g => {
            const maxDays = maxDaysFor(g.courseTitle);
              const isExpanded = expandedOpenCourse === g.courseNumber;
              return (
                <div key={g.courseNumber}>
                  <div className="px-5 py-3 flex items-center justify-between gap-3">
                    <button onClick={() => setExpandedOpenCourse(isExpanded ? null : g.courseNumber)}
                      className="flex-1 min-w-0 text-left flex items-center gap-2 hover:bg-slate-50 -mx-2 px-2 py-1 rounded-lg transition-colors">
                      <ChevronRight className={`w-4 h-4 text-slate-300 transition-transform shrink-0 ${isExpanded ? "rotate-90" : ""}`} />
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-slate-800 truncate">#{g.courseNumber} — {g.courseTitle}</p>
                        <p className="text-xs text-slate-500">{g.records.length} coach{g.records.length === 1 ? "" : "es"} tracked · out of {maxDays} days</p>
                      </div>
                    </button>
                    <button onClick={() => closeCourse(g.courseNumber)}
                      className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 border border-slate-300 px-3 py-1.5 rounded-lg hover:bg-slate-100 whitespace-nowrap shrink-0">
                      <Check className="w-3.5 h-3.5" /> Close Course
                    </button>
                  </div>
                  {isExpanded && (
                    <div className="px-5 pb-4 space-y-3">
                      <div className="rounded-lg border border-indigo-200 bg-indigo-50 p-3">
                        <p className="text-xs font-semibold text-indigo-800 mb-1.5">Update attendance for all coaches in this course</p>
                        <div className="flex items-center gap-2 flex-wrap">
                          <input type="number" min="0" max={maxDays} placeholder={`Days completed (0–${maxDays})`}
                            value={groupDaysInputs[g.courseNumber] ?? ""}
                            onChange={e => setGroupDaysInputs(prev => ({ ...prev, [g.courseNumber]: e.target.value }))}
                            className="border border-slate-300 rounded-lg px-3 py-2 text-sm w-44 bg-white" />
                          <button onClick={() => applyGroupAttendance(g)}
                            className="bg-indigo-600 text-white text-sm font-semibold px-3 py-2 rounded-lg hover:bg-indigo-700">
                            Apply to All
                          </button>
                        </div>
                      </div>
                      <div className="rounded-lg border border-violet-200 bg-violet-50 p-3">
                        <p className="text-xs font-semibold text-violet-800 mb-1.5">Update Online Modules % for all coaches in this course</p>
                        <div className="flex items-center gap-2 flex-wrap">
                          <input type="number" min="0" max="100" placeholder="Online Modules % (0–100)"
                            value={groupOnlineInputs[g.courseNumber] ?? ""}
                            onChange={e => setGroupOnlineInputs(prev => ({ ...prev, [g.courseNumber]: e.target.value }))}
                            className="border border-slate-300 rounded-lg px-3 py-2 text-sm w-48 bg-white" />
                          <button onClick={() => applyGroupOnlineModules(g)}
                            className="bg-violet-600 text-white text-sm font-semibold px-3 py-2 rounded-lg hover:bg-violet-700">
                            Apply to All
                          </button>
                        </div>
                      </div>
                      {!isADiploma(g.records[0]?.courseTitle) && (
                      <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3">
                        <p className="text-xs font-semibold text-emerald-800 mb-1.5">Formative Assessment for all coaches in this course</p>
                        <div className="flex items-center gap-3 flex-wrap">
                          {(() => {
                            const doneCount = g.records.filter(r => r.formativeAssessmentDone).length;
                            const allDone = doneCount === g.records.length;
                            return (
                              <>
                                <button onClick={() => toggleGroupFormative(g)}
                                  className={`text-sm font-semibold px-3 py-2 rounded-lg flex items-center gap-1.5 ${allDone ? "bg-white text-emerald-700 border border-emerald-300 hover:bg-emerald-100" : "bg-emerald-600 text-white hover:bg-emerald-700"}`}>
                                  <Check className="w-3.5 h-3.5" /> {allDone ? "Untick all" : "Tick all"}
                                </button>
                                <span className="text-xs text-emerald-800">{doneCount} of {g.records.length} ticked</span>
                              </>
                            );
                          })()}
                        </div>
                      </div>
                      )}
                      <div className="space-y-1.5">
                        <p className="text-xs font-semibold text-slate-500">Or update individually</p>
                        {[...g.records].sort((a, b) => a.coachName.localeCompare(b.coachName)).map(t => {
                          const currentDays = daysFromPercent(t.attendancePercent, maxDays);
                          return (
                            <div key={t.id} className="flex items-center justify-between gap-2 bg-slate-50 rounded-lg px-3 py-2">
                              <div>
                                <p className="text-sm font-medium text-slate-800">{t.coachName}</p>
                                <p className="text-xs text-slate-500">Currently {currentDays}/{maxDays} days ({t.attendancePercent}%)</p>
                              </div>
                              <div className="flex items-center gap-2 shrink-0">
                                <input type="number" min="0" max={maxDays}
                                  value={individualDaysInputs[t.id] ?? currentDays}
                                  onChange={e => setIndividualDaysInputs(prev => ({ ...prev, [t.id]: e.target.value }))}
                                  className="w-16 border border-slate-300 rounded-lg px-2 py-1.5 text-sm text-center" />
                                <button onClick={() => applyIndividualAttendance(t)}
                                  className="text-xs font-semibold text-indigo-600 hover:text-indigo-700 whitespace-nowrap">Update</button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                      <div className="space-y-1.5">
                        <p className="text-xs font-semibold text-slate-500">Or update Online Modules % individually</p>
                        {[...g.records].sort((a, b) => a.coachName.localeCompare(b.coachName)).map(t => (
                          <div key={t.id} className="flex items-center justify-between gap-2 bg-slate-50 rounded-lg px-3 py-2">
                            <div>
                              <p className="text-sm font-medium text-slate-800">{t.coachName}</p>
                              <p className="text-xs text-slate-500">Currently {t.onlineModulesPercent || 0}%</p>
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                              <input type="number" min="0" max="100"
                                value={individualOnlineInputs[t.id] ?? (t.onlineModulesPercent || 0)}
                                onChange={e => setIndividualOnlineInputs(prev => ({ ...prev, [t.id]: e.target.value }))}
                                className="w-16 border border-slate-300 rounded-lg px-2 py-1.5 text-sm text-center" />
                              <button onClick={() => applyIndividualOnlineModules(t)}
                                className="text-xs font-semibold text-violet-600 hover:text-violet-700 whitespace-nowrap">Update</button>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
        <button onClick={() => setCompletedCoursesExpanded(v => !v)} type="button"
          className="w-full flex items-center gap-2 text-left px-5 py-3 border-b border-slate-100 hover:bg-slate-50 transition-colors">
          <ChevronRight className={`w-4 h-4 text-slate-500 transition-transform shrink-0 ${completedCoursesExpanded ? "rotate-90" : ""}`} />
          <h3 className="font-semibold text-slate-800 text-sm flex-1">Closed Courses</h3>
          <span className="text-xs text-slate-500">{completedGroups.length} course{completedGroups.length === 1 ? "" : "s"}</span>
        </button>
        {completedCoursesExpanded && (completedGroups.length === 0 ? (
          <div className="p-6 text-center text-slate-500 text-sm">No completed courses yet.</div>
        ) : (
          <div className="divide-y divide-slate-100">
            {completedGroups.map(g => (
              <div key={g.courseNumber}>
                <div className="px-5 py-3 flex items-center justify-between gap-3">
                  <button onClick={() => setExpandedCourse(expandedCourse === g.courseNumber ? null : g.courseNumber)}
                    className="flex-1 min-w-0 text-left flex items-center gap-2 hover:bg-slate-50 -mx-2 px-2 py-1 rounded-lg transition-colors">
                    <ChevronRight className={`w-4 h-4 text-slate-300 transition-transform shrink-0 ${expandedCourse === g.courseNumber ? "rotate-90" : ""}`} />
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-slate-800 truncate">#{g.courseNumber} — {g.courseTitle}</p>
                      <p className="text-xs text-slate-500">{g.records.length} coach{g.records.length === 1 ? "" : "es"} tracked</p>
                    </div>
                  </button>
                  <button onClick={() => reopenCourse(g.courseNumber)}
                    className="flex items-center gap-1.5 text-xs font-semibold text-indigo-600 border border-indigo-200 px-3 py-1.5 rounded-lg hover:bg-indigo-50 whitespace-nowrap shrink-0">
                    <ChevronLeft className="w-3.5 h-3.5" /> Reopen Course
                  </button>
                </div>
                {expandedCourse === g.courseNumber && (
                  <div className="px-5 pb-3 space-y-2">
                    {[...g.records].sort((a, b) => a.coachName.localeCompare(b.coachName)).map(t => {
                      const { done, total } = courseworkProgress(t, coachTopicsFor(t.coachId));
                      const complete = isCoachFullyComplete(t, coachTopicsFor(t.coachId));
                      return (
                        <div key={t.id} className="flex items-center justify-between gap-2 bg-slate-50 rounded-lg px-3 py-2">
                          <div>
                            <p className="text-sm font-medium text-slate-800">{t.coachName}</p>
                            <p className="text-xs text-slate-500">
                              Attendance {t.attendancePercent}%{total > 0 ? ` · Coursework ${done}/${total}` : ""}
                            </p>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <span className={`text-xs font-semibold px-2 py-0.5 rounded-full ${complete ? "bg-emerald-100 text-emerald-700" : "bg-amber-100 text-amber-700"}`}>
                              {complete ? "Completed" : "Incomplete"}
                            </span>
                            <button onClick={() => goHistory(t.coachId)} className="text-xs font-semibold text-indigo-600 hover:text-indigo-700 whitespace-nowrap">History</button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            ))}
          </div>
        ))}
      </div>

      <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
        <div className="px-5 py-3 border-b border-slate-100">
          <h3 className="font-semibold text-slate-800 text-sm">Outstanding Coaches</h3>
          <p className="text-xs text-slate-500">Coaches from Closed Courses who still have outstanding attendance or coursework.</p>
        </div>
        {incompleteByCourse.length === 0 ? (
          <div className="p-6 text-center text-slate-500 text-sm">No outstanding coaches on any completed course.</div>
        ) : (
          <div className="divide-y divide-slate-100">
            {incompleteByCourse.map(g => {
              const isExpanded = expandedIncompleteCourse === g.courseNumber;
              return (
                <div key={g.courseNumber}>
                  <button onClick={() => setExpandedIncompleteCourse(isExpanded ? null : g.courseNumber)} type="button"
                    style={{ borderLeftColor: memberFederationColor(g.memberFederation) }}
                    className="w-full flex items-center gap-2 text-left px-5 py-3 hover:bg-slate-50 transition-colors border-l-4">
                    <ChevronRight className={`w-4 h-4 text-slate-300 transition-transform shrink-0 ${isExpanded ? "rotate-90" : ""}`} />
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-semibold text-slate-800 truncate">#{g.courseNumber} — {g.courseTitle}</p>
                    </div>
                    <span className="text-xs font-semibold text-red-600 shrink-0 whitespace-nowrap">{g.entries.length} incomplete</span>
                  </button>
                  {isExpanded && (
                    <div className="pb-1">
                      {g.entries.map(t => {
                        const cardCoach = coaches.find(c => c.id === t.coachId);
                        const items = t.total > 0 ? courseworkItems(t, cardCoach?.topics, t.team) : [];
                        const outstandingItems = items.filter(i => !i.done);
                        return (
                          <div key={t.id} className="px-5 py-3 border-t border-slate-100">
                            <div className="flex items-center justify-between gap-3">
                              <div>
                                <button type="button" onClick={function handleOpenCompletedTaskClick() { openCompletedTaskFn(t.id); }} className="text-sm font-medium text-slate-800 hover:text-indigo-600 hover:underline text-left">{t.coachName}</button>
                                <p className="text-xs text-slate-500">
                                  Attendance {t.attendancePercent}%{t.total > 0 ? ` · Coursework ${t.done}/${t.total}` : ""}
                                </p>
                                {t.attendancePercent < 100 && (
                                  <p className="text-xs font-semibold text-red-600 mt-0.5">Attendance not yet 100%</p>
                                )}
                              </div>
                              <button onClick={() => goHistory(t.coachId)} className="text-xs font-semibold text-indigo-600 hover:text-indigo-700 whitespace-nowrap shrink-0">History</button>
                            </div>
                            {outstandingItems.length > 0 && (
                              <div className="mt-2 space-y-1">
                                {outstandingItems.map((item, i) => {
                                  const isNyc = item.outcome === "Not Yet Competent";
                                  const isPercentBased = item.label === "Online Modules";
                                  return (
                                    <label key={i} className={`flex items-center gap-2 text-xs ${isNyc ? "text-red-500" : isPercentBased ? "text-slate-500" : "text-slate-600 cursor-pointer"}`}>
                                      <input type="checkbox" checked={false} disabled={isNyc || isPercentBased} onChange={() => toggleOutstandingItem(t, item.label)}
                                        className="rounded border-slate-300 disabled:opacity-40 disabled:cursor-not-allowed" />
                                      <span><ItemObsLink observations={observations} record={t} label={item.label} text={item.display} onViewReport={onViewReport} onEditDraft={onEditDraft} />{isNyc ? " — Not Yet Competent, needs re-observation" : isPercentBased ? ` — ${item.percent || 0}% (update % in Coaches Progress)` : ""}</span>
                                    </label>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

// A banner that starts collapsed and expands on click — used in Logistics
// to keep CETs, Courses, and Coaches out of the way until wanted. Content
// is only actually mounted/rendered once expanded, not just visually hidden.
const PRESENCE_ROLE_LABEL = { master: "Full Admin", lead: "MF Admin", coordinator: "MF Coordinator", course: "Course Admin", fifa: "FIFA", cet: "CET", admin: "Admin" };
// Full Admin and MF Admin: who is signed in now, plus the activity log (server-recorded + app-reported entries).
function ActivityLogSection({ creds }) {
  const [open, setOpen] = useState(false);
  const [entries, setEntries] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [who, setWho] = useState("");
  const [kind, setKind] = useState("all");
  const [q, setQ] = useState("");
  const [shown, setShown] = useState(100);
  const [presence, setPresence] = useState(null);
  async function loadPresence() {
    try {
      const res = await fetch("/api/admin/presence", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: creds.name, pin: creds.pin }) });
      const j = await res.json().catch(() => ({}));
      if (res.ok) setPresence(j);
    } catch (e) { /* leave the last list showing */ }
  }
  useEffect(() => {
    if (!open) return;
    const id = setInterval(loadPresence, 30000);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  async function load() {
    loadPresence();
    setBusy(true); setError("");
    try {
      const res = await fetch("/api/admin/activity", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: creds.name, pin: creds.pin }) });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) setError(j.error || "Could not load the activity log.");
      else { setEntries(j.entries || []); setShown(100); }
    } catch (e) { setError("Could not reach the server."); }
    setBusy(false);
  }
  const people = entries ? [...new Map(entries.map(e => [e.who.toLowerCase(), e])).values()].map(e => e.who).sort() : [];
  const filtered = (entries || []).filter(e =>
    (!who || e.who.toLowerCase() === who.toLowerCase()) &&
    (kind === "all" || (kind === "failed" ? e.ok === false : kind === e.source)) &&
    (!q || (e.action + " " + e.detail + " " + e.who).toLowerCase().includes(q.toLowerCase())));
  const fmt = (t) => new Date(t).toLocaleString("en-AU", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
  function exportCsv() {
    const esc = (v) => '"' + String(v == null ? "" : v).replace(/"/g, '""') + '"';
    const rows = [["When", "Initials", "Name", "Role", "Action", "Detail", "Source", "Failed"], ...filtered.map(e => [new Date(e.t).toISOString(), e.initials, e.who, e.role, e.action, e.detail, e.source === "server" ? "server-recorded" : "app-reported", e.ok === false ? "yes" : ""])];
    const blob = new Blob([rows.map(r => r.map(esc).join(",")).join("\n")], { type: "text/csv" });
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = "coda-activity-log.csv"; a.click();
  }
  return (
    <div className="border-t border-slate-100 pt-3">
      <div className="flex items-center justify-between gap-2 mb-1">
        <p className="text-sm font-semibold text-slate-800">Activity log and who's online (Full Admin and MF Admin only)</p>
        {!open && <button onClick={() => { setOpen(true); load(); }} className="text-xs font-semibold text-indigo-600 hover:text-indigo-700">Open log</button>}
      </div>
      <p className="text-xs text-slate-500 mb-2">Who did what, by initials. <b>Server-recorded</b> entries (sign-ins, wrong PINs, admin and access changes, course renames) are written by the server and can be trusted. <b>App-reported</b> entries (deletes, imports, submits, edits, close/reopen) come from the browser, so treat them as a good guide rather than proof.</p>
      {open && (
        <div>
          <div className="rounded-lg border border-emerald-200 bg-emerald-50/50 p-2.5 mb-3">
            <p className="text-xs font-semibold text-emerald-800 mb-1">Online now{presence && !presence.unavailable ? " (" + presence.online.length + ")" : ""}</p>
            {!presence && <p className="text-xs text-slate-500">Loading…</p>}
            {presence && presence.unavailable && <p className="text-xs text-amber-700">Online status is not set up yet. Run the presence migration in Supabase first.</p>}
            {presence && !presence.unavailable && !presence.online.length && <p className="text-xs text-slate-500">No one is signed in right now.</p>}
            {presence && presence.online.map(p => (
              <div key={p.who} className="flex items-center gap-2 text-xs py-0.5">
                <span className="w-2 h-2 rounded-full bg-emerald-500 shrink-0" />
                <span className="font-semibold text-slate-800">{p.who}</span>
                <span className="text-slate-500">{PRESENCE_ROLE_LABEL[p.role] || p.role} · since {new Date(p.since).toLocaleTimeString("en-AU", { hour: "2-digit", minute: "2-digit" })}</span>
              </div>
            ))}
            {presence && !presence.unavailable && presence.recent.length > 0 && (
              <p className="text-[11px] text-slate-500 mt-1.5">Seen in the last 24 hours: {presence.recent.slice(0, 12).map(p => p.who + " (" + new Date(p.lastSeen).toLocaleTimeString("en-AU", { hour: "2-digit", minute: "2-digit" }) + ")").join(", ")}{presence.recent.length > 12 ? "…" : ""}</p>
            )}
            <p className="text-[11px] text-slate-400 mt-1">Based on each signed-in tab checking in about once a minute, so it can lag by a few minutes. Updates every 30 seconds while this is open.</p>
          </div>
          <div className="flex flex-wrap items-center gap-2 mb-2">
            <select value={who} onChange={e => { setWho(e.target.value); setShown(100); }} className="border border-slate-300 rounded-lg px-2 py-1.5 text-xs">
              <option value="">Everyone</option>
              {people.map(p => <option key={p} value={p}>{p}</option>)}
            </select>
            <select value={kind} onChange={e => { setKind(e.target.value); setShown(100); }} className="border border-slate-300 rounded-lg px-2 py-1.5 text-xs">
              <option value="all">All entries</option>
              <option value="server">Server-recorded</option>
              <option value="app">App-reported</option>
              <option value="failed">Failed sign-ins</option>
            </select>
            <input value={q} onChange={e => { setQ(e.target.value); setShown(100); }} placeholder="Search…" className="border border-slate-300 rounded-lg px-2 py-1.5 text-xs flex-1 min-w-[8rem]" />
            <button onClick={load} disabled={busy} className="text-xs font-semibold text-indigo-600 hover:text-indigo-700">{busy ? "Loading…" : "Refresh"}</button>
            <button onClick={exportCsv} disabled={!filtered.length} className="text-xs font-semibold text-indigo-600 hover:text-indigo-700">Export CSV</button>
            <button onClick={() => setOpen(false)} className="text-xs text-slate-500 hover:text-slate-700">Close</button>
          </div>
          {error && <p className="text-xs text-red-600 mb-2">{error}</p>}
          {entries && !filtered.length && <p className="text-xs text-slate-500">No activity matches.</p>}
          <div className="max-h-96 overflow-y-auto border border-slate-200 rounded-lg divide-y divide-slate-100">
            {filtered.slice(0, shown).map((e, i) => (
              <div key={e.t + "-" + i} className="flex items-start gap-2 px-2 py-1.5 text-xs">
                <span title={e.who} className={"shrink-0 w-8 h-8 rounded-full flex items-center justify-center font-bold " + (e.ok === false ? "bg-red-100 text-red-700" : "bg-indigo-100 text-indigo-700")}>{e.initials}</span>
                <div className="min-w-0 flex-1">
                  <p className="text-slate-800"><b>{e.action}</b>{e.detail ? " — " + e.detail : ""}</p>
                  <p className="text-slate-500">{e.who}{e.role ? " (" + e.role + ")" : ""} · {fmt(e.t)} · {e.source === "server" ? "server-recorded" : "app-reported"}</p>
                </div>
              </div>
            ))}
          </div>
          {filtered.length > shown && <button onClick={() => setShown(shown + 200)} className="mt-2 text-xs font-semibold text-indigo-600">Show more ({filtered.length - shown} left)</button>}
        </div>
      )}
    </div>
  );
}

function CollapsibleSection({ title, count, sectionKey, expandedSections, setExpandedSections, children }) {
  const isExpanded = expandedSections.has(sectionKey);
  return (
    <div>
      <button onClick={() => setExpandedSections(prev => {
          const next = new Set(prev);
          if (next.has(sectionKey)) next.delete(sectionKey); else next.add(sectionKey);
          return next;
        })} type="button"
        className="w-full flex items-center gap-2 text-left bg-slate-100 hover:bg-slate-200 transition-colors rounded-lg px-4 py-3 mb-3">
        <ChevronRight className={`w-4 h-4 text-slate-500 transition-transform shrink-0 ${isExpanded ? "rotate-90" : ""}`} />
        <p className="text-base font-bold text-slate-800 flex-1">{title}</p>
        <span className="text-xs font-medium text-slate-500">{count}</span>
      </button>
      {isExpanded && children}
    </div>
  );
}

function StatCard({ label, value, icon: Icon }) {
  return (
    <div className="bg-white rounded-xl border border-slate-200 p-4 flex items-center gap-3">
      <div className="w-10 h-10 rounded-lg bg-slate-100 flex items-center justify-center">
        <Icon className="w-5 h-5 text-slate-600" />
      </div>
      <div>
        <p className="text-2xl font-bold text-slate-900 leading-tight">{value}</p>
        <p className="text-xs text-slate-500">{label}</p>
      </div>
    </div>
  );
}

function RemoveAllBar({ label, count, onClear, warningText, adminSettings, adminLockouts, recordAdminAttempt, masterOnly }) {
  const [confirmClear, setConfirmClear] = useState(false);
  const [adminName, setAdminName] = useState("");
  const [pin, setPin] = useState("");
  const [clearError, setClearError] = useState(false);
  const [scopeError, setScopeError] = useState("");

  function handleOpenConfirm() {
    setConfirmClear(true);
    setAdminName("");
    setPin("");
    setClearError(false);
    setScopeError("");
  }

  async function handleConfirmClear() {
    if (isLockedOut(adminLockouts, adminName)) {
      setClearError(true);
      return;
    }
    const { match } = await verifyAdmin(adminName, pin, "Remove data");
    if (!match) {
      setClearError(true);
      return;
    }
    if (masterOnly && !isMasterAdmin(match)) {
      setScopeError("Only a Full Admin can do this.");
      return;
    }
    if (!masterOnly && isCourseAdmin(match)) {
      setScopeError("Course Admins can't remove CETs — this needs an MF Admin (TD/CEM) or Full Admin.");
      return;
    }
    if (!masterOnly && isCoordinatorAdmin(match)) {
      setScopeError("MF Coordinators can't remove CETs — this needs an MF Admin (TD/CEM) or Full Admin.");
      return;
    }
    onClear(match);
    setConfirmClear(false);
    setAdminName("");
    setPin("");
    setClearError(false);
    setScopeError("");
  }

  function handleCancelClear() {
    setConfirmClear(false);
    setAdminName("");
    setPin("");
    setClearError(false);
    setScopeError("");
  }

  if (count === 0) return null;

  return (
    <div className="space-y-3 mb-3">
      <div className="flex justify-end">
        <button onClick={handleOpenConfirm} className="flex items-center gap-1.5 text-sm font-semibold text-red-600 border border-red-200 px-3 py-2 rounded-lg hover:bg-red-50">
          <Trash2 className="w-4 h-4" /> {label}
        </button>
      </div>
      {confirmClear && (
        <div className="bg-red-50 border border-red-200 rounded-lg p-3 space-y-3">
          <div className="flex items-start gap-2">
            <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
            <p className="text-sm text-red-700 flex-1">{warningText}</p>
          </div>
          <div className="pl-6 grid sm:grid-cols-2 gap-2">
            <input value={adminName} onChange={e => { setAdminName(e.target.value); setClearError(false); }} placeholder="Admin name"
              className={`border rounded-lg px-3 py-2 text-sm ${clearError ? "border-red-400" : "border-red-200"}`} />
            <input type="password" inputMode="numeric" maxLength={6} value={pin}
              onChange={e => { setPin(e.target.value.replace(/\D/g, "").slice(0, 6)); setClearError(false); }}
              onKeyDown={e => { if (e.key === "Enter") handleConfirmClear(); }} placeholder="Admin PIN"
              className={`border rounded-lg px-3 py-2 text-sm text-center tracking-widest ${clearError ? "border-red-400" : "border-red-200"}`} />
          </div>
          <div className="pl-6 flex items-center gap-2">
            <button onClick={handleConfirmClear} className="text-sm font-semibold text-red-700 hover:text-red-800 whitespace-nowrap">Remove All</button>
            <button onClick={handleCancelClear} className="text-sm text-slate-500 hover:text-slate-700 whitespace-nowrap">Cancel</button>
          </div>
          {clearError && (
            <p className="text-xs text-red-600 pl-6">
              {isLockedOut(adminLockouts, adminName)
                ? `Too many incorrect attempts — locked for ${lockoutRemainingMinutes(adminLockouts, adminName)} more minute${lockoutRemainingMinutes(adminLockouts, adminName) === 1 ? "" : "s"}.`
                : "Incorrect admin name or PIN."}
            </p>
          )}
          {scopeError && <p className="text-xs text-red-600 pl-6">{scopeError}</p>}
        </div>
      )}
    </div>
  );
}

function CoachesTab({ coaches, observations, saveCoaches, allObservations, saveObservations, completedTasks, saveCompletedTasks, adminSettings, adminLockouts, recordAdminAttempt, goHistory }) {
  const [showForm, setShowForm] = useState(false);
  const [name, setName] = useState("");
  const [club, setClub] = useState("");
  const [levelOption, setLevelOption] = useState("");
  const [level, setLevel] = useState("");
  const [topicsInput, setTopicsInput] = useState("");
  const [faNumberInput, setFaNumberInput] = useState("");
  const [showUpload, setShowUpload] = useState(false);
  const [parsedRows, setParsedRows] = useState(null);
  const [uploadError, setUploadError] = useState(null);
  const [parsing, setParsing] = useState(false);
  const [includeDuplicates, setIncludeDuplicates] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [courseFilter, setCourseFilter] = useState("");
  const [mfFilter, setMfFilter] = useState("");
  const [confirmDeleteId, setConfirmDeleteId] = useState(null);
  const [editingCoachMfId, setEditingCoachMfId] = useState(null);
  const [editingCoachMfSelection, setEditingCoachMfSelection] = useState([]);
  const [selectedCoachIds, setSelectedCoachIds] = useState(() => new Set());
  const [bulkCoachMfPicker, setBulkCoachMfPicker] = useState("");
  const [bulkCoachMfMsg, setBulkCoachMfMsg] = useState("");
  const [showBackfillAuth, setShowBackfillAuth] = useState(false);
  const [backfillAuthName, setBackfillAuthName] = useState("");
  const [backfillAuthPin, setBackfillAuthPin] = useState("");
  const [backfillAuthError, setBackfillAuthError] = useState(false);

  function startEditCoachMf(coach) {
    setEditingCoachMfId(coach.id);
    setEditingCoachMfSelection(coach.memberFederations || []);
  }

  function toggleEditingCoachMf(key) {
    setEditingCoachMfSelection(prev => prev.includes(key) ? prev.filter(k => k !== key) : [...prev, key]);
  }

  function saveCoachMfAssignment() {
    saveCoaches(coaches.map(c => c.id === editingCoachMfId ? { ...c, memberFederations: editingCoachMfSelection } : c));
    setEditingCoachMfId(null);
    setEditingCoachMfSelection([]);
  }

  function toggleCoachSelected(id) {
    setSelectedCoachIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }

  function toggleSelectAllVisibleCoaches(list) {
    const ids = list.map(c => c.id);
    const allSelected = ids.every(id => selectedCoachIds.has(id));
    setSelectedCoachIds(prev => {
      const next = new Set(prev);
      ids.forEach(id => { if (allSelected) next.delete(id); else next.add(id); });
      return next;
    });
  }

  function applyBulkCoachMf(mode) {
    if (!bulkCoachMfPicker || selectedCoachIds.size === 0) return;
    saveCoaches(coaches.map(c => {
      if (!selectedCoachIds.has(c.id)) return c;
      const current = c.memberFederations || [];
      const next = mode === "replace" ? [bulkCoachMfPicker] : [...new Set([...current, bulkCoachMfPicker])];
      return { ...c, memberFederations: next };
    }));
    const mfLabel = (MEMBER_FEDERATIONS.find(m => m.key === bulkCoachMfPicker) || {}).label || bulkCoachMfPicker;
    setBulkCoachMfMsg(`${mode === "replace" ? "Set" : "Added"} ${mfLabel} for ${selectedCoachIds.size} coach${selectedCoachIds.size === 1 ? "" : "es"}.`);
    setSelectedCoachIds(new Set());
    setBulkCoachMfPicker("");
  }

  // For coaches with no Member Federation set yet, derive it from whatever
  // federation(s) their existing Completed Tasks and observation records
  // already show — i.e. wherever they actually did the course — instead
  // of requiring every one of them to be assigned by hand.
  const coachesBackfillableCount = coaches.filter(c => (c.memberFederations || []).length === 0).length;

  function backfillCoachMfFromHistory() {
    const mfsForCoach = {};
    (completedTasks || []).forEach(t => {
      if (!t.coachId || !t.memberFederation) return;
      if (!mfsForCoach[t.coachId]) mfsForCoach[t.coachId] = new Set();
      mfsForCoach[t.coachId].add(t.memberFederation);
    });
    (allObservations || []).forEach(o => {
      if (!o.coachId || !o.memberFederation) return;
      if (!mfsForCoach[o.coachId]) mfsForCoach[o.coachId] = new Set();
      mfsForCoach[o.coachId].add(o.memberFederation);
    });
    let updatedCount = 0;
    const nextCoaches = coaches.map(c => {
      if ((c.memberFederations || []).length > 0) return c;
      const derived = mfsForCoach[c.id];
      if (!derived || derived.size === 0) return c;
      updatedCount++;
      return { ...c, memberFederations: [...derived] };
    });
    saveCoaches(nextCoaches);
    setBulkCoachMfMsg(`Assigned Member Federation(s) to ${updatedCount} coach${updatedCount === 1 ? "" : "es"} from their course history. ${coachesBackfillableCount - updatedCount} coach${(coachesBackfillableCount - updatedCount) === 1 ? "" : "es"} had no Coaches Progress or observation record to derive a federation from.`);
  }

  async function handleBackfillAuth() {
    if (isLockedOut(adminLockouts, backfillAuthName)) {
      setBackfillAuthError(true);
      return;
    }
    const { match } = await verifyAdmin(backfillAuthName, backfillAuthPin, "Backfill records");
    if (!match || !isMasterAdmin(match)) {
      setBackfillAuthError(true);
      return;
    }
    backfillCoachMfFromHistory();
    setShowBackfillAuth(false);
    setBackfillAuthName(""); setBackfillAuthPin(""); setBackfillAuthError(false);
  }

  const [idpEditingId, setIdpEditingId] = useState(null);
  const [idpLink, setIdpLink] = useState(null);
  const [idpLinkBusy, setIdpLinkBusy] = useState(false);
  const [idpLinkError, setIdpLinkError] = useState("");
  const [idpLinkCopied, setIdpLinkCopied] = useState(false);
  const [idpForm, setIdpForm] = useState(emptyIdp());
  const [idpParsing, setIdpParsing] = useState(false);
  const [idpError, setIdpError] = useState("");

  // Duplicate detection & merge — real need after importing data from a
  // second export lineage under different ids for the same real people
  // (matching on import is by id, not name, so the same person can end up
  // with two profiles). Grouped by exact trimmed/lowercased name; a merge
  // keeps one canonical coach record, reassigns every observation and
  // completed-task record from the other(s) onto it, merges whatever
  // fields the duplicates had, then removes the now-redundant profiles.
  const [showDuplicates, setShowDuplicates] = useState(false);
  const [mergeAuthName, setMergeAuthName] = useState("");
  const [mergeAuthPin, setMergeAuthPin] = useState("");
  const [mergeAuthed, setMergeAuthed] = useState(false);
  const [mergeAuthError, setMergeAuthError] = useState(false);
  const [mergingKey, setMergingKey] = useState(null);
  const [mergeResultMsg, setMergeResultMsg] = useState("");
  const [mergeAuthScopeError, setMergeAuthScopeError] = useState("");

  const duplicateGroups = (() => {
    const byName = {};
    coaches.forEach(c => {
      const key = (c.name || "").trim().toLowerCase();
      if (!key) return;
      if (!byName[key]) byName[key] = [];
      byName[key].push(c);
    });
    return Object.values(byName).filter(g => g.length > 1).sort((a, b) => a[0].name.localeCompare(b[0].name));
  })();

  function coachCompletenessScore(c) {
    let score = 0;
    if ((c.club || "").trim()) score++;
    if ((c.level || "").trim()) score++;
    if ((c.faNumber || "").trim()) score++;
    if ((c.topics || []).length) score += c.topics.length;
    if (idpHasContent(c.idp)) score += 3;
    return score;
  }

  async function handleMergeAuth() {
    if (isLockedOut(adminLockouts, mergeAuthName)) {
      setMergeAuthError(true);
      return;
    }
    const { match } = await verifyAdmin(mergeAuthName, mergeAuthPin, "Merge records");
    if (!match) {
      setMergeAuthError(true);
      return;
    }
    if (!isMasterAdmin(match)) {
      setMergeAuthError(false);
      setMergeAuthScopeError("Only a Full Admin can merge coach profiles — coach profiles aren't tagged to a Member Federation.");
      return;
    }
    setMergeAuthed(true);
    setMergeAuthError(false);
    setMergeAuthScopeError("");
  }

  async function mergeGroup(group) {
    const groupKey = group.map(c => c.id).join(",");
    setMergingKey(groupKey);
    setMergeResultMsg("");
    try {
      const sorted = [...group].sort((a, b) => coachCompletenessScore(b) - coachCompletenessScore(a));
      const canonical = sorted[0];
      const duplicates = sorted.slice(1);
      const duplicateIds = new Set(duplicates.map(d => d.id));

      const mergedTopics = [...new Set([...(canonical.topics || []), ...duplicates.flatMap(d => d.topics || [])])];
      const mergedClub = (canonical.club || "").trim() || duplicates.map(d => (d.club || "").trim()).find(Boolean) || "";
      const mergedLevel = (canonical.level || "").trim() || duplicates.map(d => (d.level || "").trim()).find(Boolean) || "";
      const mergedFa = (canonical.faNumber || "").trim() || duplicates.map(d => (d.faNumber || "").trim()).find(Boolean) || "";
      const mergedIdp = idpHasContent(canonical.idp) ? canonical.idp : duplicates.map(d => d.idp).find(idpHasContent) || canonical.idp;

      const updatedCanonical = { ...canonical, club: mergedClub, level: mergedLevel, faNumber: mergedFa, topics: mergedTopics, idp: mergedIdp };

      const nextCoaches = coaches.filter(c => !duplicateIds.has(c.id)).map(c => c.id === canonical.id ? updatedCanonical : c);
      const nextObservations = (allObservations || []).map(o => duplicateIds.has(o.coachId) ? { ...o, coachId: canonical.id } : o);
      const nextCompletedTasks = (completedTasks || []).map(t => duplicateIds.has(t.coachId) ? { ...t, coachId: canonical.id } : t);

      await saveCoaches(nextCoaches);
      if (saveObservations) await saveObservations(nextObservations);
      if (saveCompletedTasks) await saveCompletedTasks(nextCompletedTasks);

      setMergeResultMsg(`Merged ${group.length} profiles for "${canonical.name}" into one.`);
    } catch (e) {
      setMergeResultMsg("Something went wrong merging that group — nothing was changed. Try again.");
    }
    setMergingKey(null);
  }

  function openIdpEditor(coach) {
    // Opening the IDP counts as seeing the coach's latest submission, so the "New" badge clears.
    const sub = coach.idp && coach.idp.candidate && coach.idp.candidate.submittedAt;
    if (sub && coach.idpSeenAt !== sub) saveCoaches(coaches.map(c => c.id === coach.id ? { ...c, idpSeenAt: sub } : c));
    setIdpEditingId(coach.id);
    setIdpForm(coach.idp ? { ...emptyIdp(), ...coach.idp } : emptyIdp());
    setIdpError("");
    setIdpLink(null); setIdpLinkError(""); setIdpLinkCopied(false);
    idpLinkApi({ action: "status", coachId: coach.id }).then(setIdpLink, () => setIdpLink({ active: false, unavailable: true }));
  }

  async function makeIdpLink(coach) {
    setIdpLinkBusy(true); setIdpLinkError("");
    try {
      setIdpLink(await idpLinkApi({ action: "create", coachId: coach.id, coachName: coach.name, club: coach.club || "", level: coach.level || "", who: (ACTIVITY_WHO && ACTIVITY_WHO.who) || "" }));
    } catch (e) { setIdpLinkError(e.message || "Could not make the link."); }
    setIdpLinkBusy(false);
  }

  async function stopIdpLink(coach) {
    setIdpLinkBusy(true); setIdpLinkError("");
    try { await idpLinkApi({ action: "revoke", coachId: coach.id }); setIdpLink({ active: false }); }
    catch (e) { setIdpLinkError(e.message || "Could not turn the link off."); }
    setIdpLinkBusy(false);
  }

  async function copyIdpLink(url) {
    try { await navigator.clipboard.writeText(url); setIdpLinkCopied(true); setTimeout(() => setIdpLinkCopied(false), 2500); }
    catch (e) { window.prompt("Copy this link:", url); }
  }

  // Puts the coach's own answers into the IDP fields above without losing anything already written there.
  function useCoachAnswers(coach) {
    const cand = (coach.idp && coach.idp.candidate) || {};
    setIdpForm(prev => {
      const next = { ...prev };
      ["strengths", "performanceGap", "goalsPlan"].forEach(k => {
        const v = (cand[k] || "").trim();
        if (!v) return;
        const have = (next[k] || "").trim();
        if (!have) next[k] = v;
        else if (!have.includes(v)) next[k] = have + "\n" + v;
      });
      ["yearsCoaching", "qualifications", "mentor"].forEach(k => { if (!(next[k] || "").trim() && (cand[k] || "").trim()) next[k] = cand[k]; });
      return next;
    });
  }

  function closeIdpEditor() {
    setIdpEditingId(null);
    setIdpForm(emptyIdp());
    setIdpError("");
  }

  function setIdpField(key, val) {
    setIdpForm(prev => ({ ...prev, [key]: val }));
  }
  function setIdpNote(key, val) {
    setIdpForm(prev => ({ ...prev, cetNotes: { ...(prev.cetNotes || {}), [key]: val } }));
  }

  function handleIdpFile(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    const isDocx = /\.docx$/i.test(file.name);
    const isPdf = /\.pdf$/i.test(file.name);
    if (!isDocx && !isPdf) {
      setIdpError("Please upload a .docx or .pdf file.");
      return;
    }
    setIdpParsing(true);
    setIdpError("");
    const reader = new FileReader();
    reader.onload = async (ev) => {
      try {
        const arrayBuffer = ev.target.result;
        const text = isPdf
          ? stripAssessmentRubric(await extractPdfText(arrayBuffer), (coaches.find(c => c.id === idpEditingId) || {}).name)
          : await extractDocxText(arrayBuffer, (coaches.find(c => c.id === idpEditingId) || {}).name);
        const trimmedText = text.trim();
        // Best-effort auto-fill: only touches fields the CET hasn’t already
        // typed into, so a manually-entered value is never overwritten by
        // a heuristic guess from the document.
        const parsed = parseIdpText(trimmedText);
        setIdpForm(prev => {
          const next = { ...prev, fileName: file.name, fileText: trimmedText };
          Object.keys(parsed).forEach(key => {
            if (!prev[key] && parsed[key]) next[key] = parsed[key];
          });
          return next;
        });
      } catch (err) {
        setIdpError("Could not read this document. You can still fill in the fields manually.");
      }
      setIdpParsing(false);
    };
    reader.onerror = () => { setIdpError("Could not read this file."); setIdpParsing(false); };
    reader.readAsArrayBuffer(file);
  }

  function removeIdpFile() {
    setIdpForm(prev => ({ ...prev, fileName: "", fileText: "" }));
  }

  function saveIdp() {
    saveCoaches(coaches.map(c => c.id === idpEditingId
      ? { ...c, idp: { ...idpForm, candidate: c.idp && c.idp.candidate, updatedAt: new Date().toISOString() } }
      : c));
    closeIdpEditor();
  }

  function handleDownloadIdpPdf(coach) {
    const idp = coach.idp || {};
    const win = window.open("", "_blank");
    if (!win) {
      alert("Please allow pop-ups for this site to download a PDF.");
      return;
    }
    const esc = (s) => (s || "").toString().replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    win.document.write(`
      <html>
        <head><title>${esc(coach.name)} - Individual Development Plan</title></head>
        <body style="margin:0; font-family: -apple-system, Helvetica, Arial, sans-serif; padding: 32px; color:#1e293b;">
          <h1 style="margin:0 0 4px 0;">Coach Development Plan</h1>
          <p style="color:#64748b; margin:0 0 20px 0;">${esc(idp.qualifications) || esc(coach.level) || "Individual Development Plan"}</p>
          <table style="width:100%; font-size:13px; margin-bottom:20px; border-collapse:collapse;">
            <tr>
              <td style="padding:4px 0;"><strong>Name:</strong> ${esc(coach.name)}</td>
              <td style="padding:4px 0;"><strong>Team:</strong> ${esc(coach.club) || "—"}</td>
            </tr>
            <tr>
              <td style="padding:4px 0;"><strong style="text-decoration:underline;">Years Coaching:</strong> ${esc(idp.yearsCoaching) || "—"}</td>
              <td style="padding:4px 0;"><strong style="text-decoration:underline;">Qualifications:</strong> ${esc(idp.qualifications) || esc(coach.level) || "—"}</td>
            </tr>
            <tr>
              <td style="padding:4px 0;" colspan="2"><strong style="text-decoration:underline;">Mentor:</strong> ${esc(idp.mentor) || "—"}</td>
            </tr>
          </table>
          <h3 style="margin-bottom:4px; text-decoration:underline;">Strengths</h3>
          <p style="font-size:13px; margin-top:0; white-space:pre-wrap;">${esc(idp.strengths) || "—"}</p>
          <h3 style="margin-bottom:4px; text-decoration:underline;">Performance Gap</h3>
          <p style="font-size:13px; margin-top:0; white-space:pre-wrap;">${esc(idp.performanceGap) || "—"}</p>
          <h3 style="margin-bottom:4px; text-decoration:underline;">Goals / Plan</h3>
          <p style="font-size:13px; margin-top:0; white-space:pre-wrap;">${esc(idp.goalsPlan) || "—"}</p>
          ${idpHasCandidate(idp) ? `<h3 style="margin-bottom:4px; text-decoration:underline;">Coach's Own Answers${idp.candidate.submittedAt ? " (" + new Date(idp.candidate.submittedAt).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" }) + ")" : ""}</h3>
          <p style="font-size:13px; margin:0 0 4px 0;"><strong>Strengths:</strong></p><p style="font-size:13px; margin-top:0; white-space:pre-wrap;">${esc(idp.candidate.strengths) || "—"}</p>
          <p style="font-size:13px; margin:0 0 4px 0;"><strong>Performance Gap:</strong></p><p style="font-size:13px; margin-top:0; white-space:pre-wrap;">${esc(idp.candidate.performanceGap) || "—"}</p>
          <p style="font-size:13px; margin:0 0 4px 0;"><strong>Goals / Plan:</strong></p><p style="font-size:13px; margin-top:0; white-space:pre-wrap;">${esc(idp.candidate.goalsPlan) || "—"}</p>` : ""}
          ${idpHasCetNotes(idp) ? `<h3 style="margin-bottom:4px; text-decoration:underline;">CET Notes</h3>
          ${idp.cetNotes.goalsPlan ? `<p style="font-size:13px; margin:0 0 4px 0;"><strong>Action plan:</strong></p><p style="font-size:13px; margin-top:0; white-space:pre-wrap;">${esc(idp.cetNotes.goalsPlan)}</p>` : ""}
          ${idp.cetNotes.performanceGap ? `<p style="font-size:13px; margin:0 0 4px 0;"><strong>Performance Gap:</strong></p><p style="font-size:13px; margin-top:0; white-space:pre-wrap;">${esc(idp.cetNotes.performanceGap)}</p>` : ""}
          ${idp.cetNotes.strengths ? `<p style="font-size:13px; margin:0 0 4px 0;"><strong>Strengths:</strong></p><p style="font-size:13px; margin-top:0; white-space:pre-wrap;">${esc(idp.cetNotes.strengths)}</p>` : ""}` : ""}
          ${stripAssessmentRubric(idp.fileText, coach.name) ? `<h3 style="margin-bottom:4px; text-decoration:underline;">Uploaded Document Notes</h3>${idpNotesHtml(idp.fileText, esc, coach.name)}` : ""}
          <script>window.onload = function(){ window.print(); };</script>
        </body>
      </html>
    `);
    win.document.close();
  }

  function handleLevelOptionChange(value) {
    setLevelOption(value);
    setLevel(value === "__other__" ? "" : value);
  }

  function addCoach() {
    if (!name.trim()) return;
    const topics = topicsInput.trim() ? topicsInput.split(/[;,]/).map(t => t.trim()).filter(Boolean) : [];
    const newCoach = { id: uid(), name: tidyPersonName(name), club: tidyCourseText(club), level: level.trim(), topics, faNumber: faNumberInput.trim() };
    saveCoaches([...coaches, newCoach]);
    setName(""); setClub(""); setLevel(""); setLevelOption(""); setTopicsInput(""); setFaNumberInput(""); setShowForm(false);
  }

  function matchKey(name, club) {
    return `${(name || "").trim().toLowerCase()}__${(club || "").trim().toLowerCase()}`;
  }

  function normalizeRows(rows) {
    const existingKeys = new Set(coaches.map(c => matchKey(c.name, c.club)));
    const seenInFile = new Set();
    return rows
      .map(r => {
        const obj = {};
        Object.keys(r).forEach(k => { obj[k.trim().toLowerCase()] = r[k]; });
        const name = (obj.name || obj["coach name"] || obj["coach"] || "").toString().trim();
        const club = (obj.club || obj.team || obj["club / team"] || "").toString().trim();
        const level = (obj.level || obj["coaching level"] || "").toString().trim();
        const topicsRaw = (obj.topics || obj["session topics"] || obj["topics covered"] || "").toString().trim();
        const topics = topicsRaw ? topicsRaw.split(/[;,]/).map(t => t.trim()).filter(Boolean) : [];
        const faNumber = (obj["fa number"] || obj["fanumber"] || obj.fa || "").toString().trim();
        return { name, club, level, topics, faNumber };
      })
      .filter(r => r.name.length > 0)
      .map(r => {
        const key = matchKey(r.name, r.club);
        const isDuplicate = existingKeys.has(key) || seenInFile.has(key);
        seenInFile.add(key);
        return { ...r, isDuplicate };
      });
  }

  function handleFile(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadError(null);
    setParsedRows(null);
    setParsing(true);
    const isCsv = /\.csv$/i.test(file.name);

    if (isCsv) {
      const reader = new FileReader();
      reader.onload = (ev) => {
        try {
          const result = Papa.parse(ev.target.result, {
            header: true, skipEmptyLines: true, dynamicTyping: false, delimitersToGuess: [",", ";", "\t"],
          });
          const rows = normalizeRows(result.data || []);
          if (rows.length === 0) setUploadError("No valid rows found. Make sure there's a 'Name' column.");
          setParsedRows(rows);
        } catch (err) {
          setUploadError("Could not parse this CSV file.");
        }
        setParsing(false);
      };
      reader.onerror = () => { setUploadError("Could not read this file."); setParsing(false); };
      reader.readAsText(file);
    } else {
      setUploadError("Please upload a .csv file.");
      setParsing(false);
    }
  }

  function confirmImport() {
    if (!parsedRows || parsedRows.length === 0) return;
    const rowsToImport = includeDuplicates ? parsedRows : parsedRows.filter(r => !r.isDuplicate);
    if (rowsToImport.length === 0) return;
    const newCoaches = rowsToImport.map(r => ({ id: uid(), name: r.name, club: r.club, level: r.level, topics: r.topics || [], faNumber: r.faNumber || "" }));
    saveCoaches([...coaches, ...newCoaches]);
    setShowUpload(false); setParsedRows(null); setUploadError(null); setIncludeDuplicates(false);
  }

  function cancelUpload() {
    setShowUpload(false); setParsedRows(null); setUploadError(null); setIncludeDuplicates(false);
  }

  function deleteCoach(id) {
    saveCoaches(coaches.filter(c => c.id !== id));
    setConfirmDeleteId(null);
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <h2 className="text-xl font-bold text-slate-900">Coaches (unassigned or workshop)</h2>
        <div className="flex gap-2">
          <button onClick={() => downloadCsv(coaches, "coaches.csv")} disabled={coaches.length === 0}
            className="flex items-center gap-1.5 text-sm font-semibold text-slate-700 border border-slate-300 px-3 py-2 rounded-lg hover:bg-slate-100 disabled:opacity-40 disabled:hover:bg-white">
            <FileText className="w-4 h-4" /> Export CSV
          </button>
          <button onClick={() => { setShowUpload(s => !s); setShowForm(false); }} className="flex items-center gap-1.5 text-sm font-semibold text-slate-700 border border-slate-300 px-3 py-2 rounded-lg hover:bg-slate-100">
            <Upload className="w-4 h-4" /> Bulk Upload
          </button>
          <button onClick={() => { setShowForm(s => !s); setShowUpload(false); }} className="flex items-center gap-1.5 text-sm font-semibold text-slate-700 border border-slate-300 px-3 py-2 rounded-lg hover:bg-slate-100">
            <Plus className="w-4 h-4" /> Add Coach
          </button>
          {duplicateGroups.length > 0 && (
            <button onClick={() => setShowDuplicates(s => !s)} className="flex items-center gap-1.5 text-sm font-semibold text-amber-700 border border-amber-300 px-3 py-2 rounded-lg hover:bg-amber-50">
              <AlertCircle className="w-4 h-4" /> {duplicateGroups.length} Duplicate{duplicateGroups.length === 1 ? "" : "s"} Found
            </button>
          )}
          {coachesBackfillableCount > 0 && (
            <button onClick={() => setShowBackfillAuth(s => !s)} className="flex items-center gap-1.5 text-sm font-semibold text-indigo-700 border border-indigo-300 px-3 py-2 rounded-lg hover:bg-indigo-50 whitespace-nowrap">
              <Award className="w-4 h-4" /> Assign MF from History ({coachesBackfillableCount})
            </button>
          )}
        </div>
      </div>

      {showBackfillAuth && (
        <div className="bg-indigo-50 border border-indigo-200 rounded-xl p-4 space-y-3">
          <p className="text-sm font-semibold text-indigo-900">Assign Member Federation from Course History</p>
          <p className="text-xs text-indigo-700">
            For the {coachesBackfillableCount} coach{coachesBackfillableCount === 1 ? "" : "es"} with no Member Federation set, this looks at their existing Coaches Progress and observation records
            and assigns whichever federation(s) those show — i.e. wherever they actually did the course. Coaches with no record at all to derive from are left unchanged. Full Admin only.
          </p>
          {bulkCoachMfMsg && <p className="text-xs font-medium text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">{bulkCoachMfMsg}</p>}
          <div className="grid sm:grid-cols-2 gap-2">
            <input value={backfillAuthName} onChange={e => { setBackfillAuthName(e.target.value); setBackfillAuthError(false); }} placeholder="Admin name"
              className={`border rounded-lg px-3 py-2 text-sm ${backfillAuthError ? "border-red-400" : "border-indigo-300"}`} />
            <input type="password" inputMode="numeric" maxLength={6} value={backfillAuthPin}
              onChange={e => { setBackfillAuthPin(e.target.value.replace(/\D/g, "").slice(0, 6)); setBackfillAuthError(false); }}
              onKeyDown={e => { if (e.key === "Enter") handleBackfillAuth(); }} placeholder="Admin PIN"
              className={`border rounded-lg px-3 py-2 text-sm text-center tracking-widest ${backfillAuthError ? "border-red-400" : "border-indigo-300"}`} />
          </div>
          <div className="flex gap-2">
            <button onClick={handleBackfillAuth} className="bg-indigo-600 text-white px-4 py-2 rounded-lg text-sm font-semibold hover:bg-indigo-700">Assign Now</button>
            <button onClick={() => setShowBackfillAuth(false)} className="text-sm text-slate-500 hover:text-slate-700">Cancel</button>
          </div>
          {backfillAuthError && (
            <p className="text-xs text-red-600">
              {isLockedOut(adminLockouts, backfillAuthName)
                ? `Too many incorrect attempts — locked for ${lockoutRemainingMinutes(adminLockouts, backfillAuthName)} more minute${lockoutRemainingMinutes(adminLockouts, backfillAuthName) === 1 ? "" : "s"}.`
                : "Incorrect admin name or PIN, or not a Full Admin."}
            </p>
          )}
        </div>
      )}

      {showDuplicates && duplicateGroups.length > 0 && (
        <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 space-y-3">
          <p className="text-sm font-semibold text-amber-900">Duplicate Coaches</p>
          <p className="text-xs text-amber-700">Same name found on more than one profile — usually from importing data twice under different IDs. Merging keeps one profile, moves all observations and completed tasks onto it, and combines whatever details each had.</p>

          {!mergeAuthed ? (
            <div className="space-y-2 pt-1">
              <p className="text-xs text-amber-700">Enter an admin name and PIN to merge duplicates.</p>
              <div className="grid sm:grid-cols-2 gap-2">
                <input value={mergeAuthName} onChange={e => { setMergeAuthName(e.target.value); setMergeAuthError(false); }} placeholder="Admin name"
                  className={`border rounded-lg px-3 py-2 text-sm ${mergeAuthError ? "border-red-400" : "border-amber-300"}`} />
                <input type="password" inputMode="numeric" maxLength={6} value={mergeAuthPin}
                  onChange={e => { setMergeAuthPin(e.target.value.replace(/\D/g, "").slice(0, 6)); setMergeAuthError(false); }} placeholder="Admin PIN"
                    onKeyDown={e => { if (e.key === "Enter") handleMergeAuth(); }}
                  className={`border rounded-lg px-3 py-2 text-sm text-center tracking-widest ${mergeAuthError ? "border-red-400" : "border-amber-300"}`} />
              </div>
              <button onClick={handleMergeAuth} className="bg-amber-600 text-white px-4 py-2 rounded-lg text-sm font-semibold hover:bg-amber-700">Unlock</button>
              {mergeAuthError && (
                <p className="text-xs text-red-600">
                  {isLockedOut(adminLockouts, mergeAuthName)
                    ? `Too many incorrect attempts — locked for ${lockoutRemainingMinutes(adminLockouts, mergeAuthName)} more minute${lockoutRemainingMinutes(adminLockouts, mergeAuthName) === 1 ? "" : "s"}.`
                    : "Incorrect admin name or PIN."}
                </p>
              )}
              {mergeAuthScopeError && <p className="text-xs text-red-600">{mergeAuthScopeError}</p>}
            </div>
          ) : (
            <div className="space-y-2">
              {mergeResultMsg && <p className="text-xs font-medium text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">{mergeResultMsg}</p>}
              {duplicateGroups.map(group => {
                const groupKey = group.map(c => c.id).join(",");
                return (
                  <div key={groupKey} className="bg-white rounded-lg border border-amber-200 p-3">
                    <div className="flex items-center justify-between gap-3 mb-2">
                      <p className="text-sm font-semibold text-slate-800">{group[0].name} <span className="text-xs font-normal text-slate-500">({group.length} profiles)</span></p>
                      <button onClick={() => mergeGroup(group)} disabled={mergingKey === groupKey}
                        className="flex items-center gap-1.5 text-xs font-semibold text-white bg-amber-600 px-3 py-1.5 rounded-lg hover:bg-amber-700 disabled:bg-slate-300 whitespace-nowrap">
                        {mergingKey === groupKey ? "Merging..." : "Merge into One"}
                      </button>
                    </div>
                    <div className="grid sm:grid-cols-2 gap-2">
                      {group.map(c => {
                        const obsCount = (allObservations || observations).filter(o => o.coachId === c.id).length;
                        return (
                          <div key={c.id} className="text-xs text-slate-500 bg-slate-50 rounded-md px-2.5 py-1.5">
                            <p className="text-slate-700 font-medium">{[c.club, c.level].filter(Boolean).join(" · ") || "No details"}</p>
                            <p>{obsCount} observation{obsCount === 1 ? "" : "s"} · {(c.topics || []).length} topic{(c.topics || []).length === 1 ? "" : "s"}{c.faNumber ? ` · FA: ${c.faNumber}` : ""}{idpHasContent(c.idp) ? " · IDP on file" : ""}</p>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {showUpload && (
        <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
          <div>
            <p className="text-sm font-semibold text-slate-800 mb-1">Bulk upload coaches</p>
            <p className="text-xs text-slate-500">Upload a .csv file with columns for Name (required), Club, Level, and Topics (semicolon or comma-separated session topics for this coach).</p>
          </div>
          <input type="file" accept=".csv" onChange={handleFile}
            className="block w-full text-sm text-slate-600 border border-slate-300 rounded-lg px-3 py-2 file:mr-3 file:py-1 file:px-3 file:rounded-md file:border-0 file:bg-slate-100 file:text-slate-700 file:text-sm" />

          {parsing && <p className="text-sm text-slate-500 flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin" /> Reading file...</p>}

          {uploadError && (
            <div className="bg-red-50 border border-red-200 text-red-700 text-sm rounded-lg px-3 py-2 flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" /> {uploadError}
            </div>
          )}

          {parsedRows && parsedRows.length > 0 && (() => {
            const dupCount = parsedRows.filter(r => r.isDuplicate).length;
            const newCount = parsedRows.length - dupCount;
            const importCount = includeDuplicates ? parsedRows.length : newCount;
            return (
              <div className="space-y-2">
                <p className="text-sm font-medium text-slate-700">
                  Found {newCount} new coach{newCount === 1 ? "" : "es"}
                  {dupCount > 0 && <span className="text-amber-600"> · {dupCount} possible duplicate{dupCount === 1 ? "" : "s"} (matched by name + club)</span>}
                </p>
                <div className="max-h-48 overflow-y-auto border border-slate-200 rounded-lg divide-y divide-slate-100">
                  {parsedRows.map((r, i) => (
                    <div key={i} className="px-3 py-2 text-sm flex items-center justify-between gap-2">
                      <span className="flex items-center gap-2">
                        <span className="font-medium text-slate-800">{r.name}</span>
                        {r.isDuplicate && <span className="text-xs font-medium bg-amber-100 text-amber-700 px-1.5 py-0.5 rounded-full">Duplicate</span>}
                      </span>
                      <span className="text-xs text-slate-500">{[r.club, r.level].filter(Boolean).join(" · ") || "—"}</span>
                    </div>
                  ))}
                </div>
                {dupCount > 0 && (
                  <label className="flex items-center gap-2 text-sm text-slate-600 cursor-pointer">
                    <input type="checkbox" checked={includeDuplicates} onChange={e => setIncludeDuplicates(e.target.checked)} className="rounded border-slate-300" />
                    Import duplicates anyway
                  </label>
                )}
                <div className="flex gap-2">
                  <button onClick={confirmImport} disabled={importCount === 0}
                    className="bg-slate-900 text-white px-4 py-2 rounded-lg text-sm font-semibold disabled:bg-slate-300">
                    Import {importCount} Coach{importCount === 1 ? "" : "es"}
                  </button>
                  <button onClick={cancelUpload} className="px-4 py-2 rounded-lg text-sm font-medium text-slate-500">Cancel</button>
                </div>
              </div>
            );
          })()}
        </div>
      )}

      {showForm && (
        <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
          <div className="grid grid-cols-3 gap-3">
            <input value={name} onChange={e => setName(e.target.value)} placeholder="Coach name" className="border border-slate-300 rounded-lg px-3 py-2 text-sm" />
            <input value={club} onChange={e => setClub(e.target.value)} placeholder="Club / Team" className="border border-slate-300 rounded-lg px-3 py-2 text-sm" />
            <AccreditationLevelSelect value={levelOption} onChange={handleLevelOptionChange} placeholder="Select coaching level..." />
          </div>
          {levelOption === "__other__" && (
            <input value={level} onChange={e => setLevel(e.target.value)} placeholder="Custom coaching level" className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm" />
          )}
          <div>
            <label className="text-xs font-medium text-slate-500 mb-1.5 block">Session Topics (comma-separated, optional)</label>
            <input value={topicsInput} onChange={e => setTopicsInput(e.target.value)} placeholder="e.g. Passing, Shooting, Defending 1v1"
              className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm" />
          </div>
          <div>
            <label className="text-xs font-medium text-slate-500 mb-1.5 block">FA Number (optional)</label>
            <input value={faNumberInput} onChange={e => setFaNumberInput(e.target.value)} placeholder="e.g. 1234567"
              className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm" />
          </div>
          <div className="flex gap-2">
            <button onClick={addCoach} className="bg-slate-900 text-white px-4 py-2 rounded-lg text-sm font-semibold">Save Coach</button>
            <button onClick={() => setShowForm(false)} className="px-4 py-2 rounded-lg text-sm font-medium text-slate-500">Cancel</button>
          </div>
        </div>
      )}

      {coaches.length === 0 ? (
        <div className="bg-white rounded-xl border border-slate-200 p-8 text-center text-slate-500 text-sm">No coaches added yet.</div>
      ) : (
        <>
          <div className="flex gap-2">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
              <input value={searchQuery} onChange={e => setSearchQuery(e.target.value)} placeholder="Search by first or last name..."
                className="w-full border border-slate-300 rounded-lg pl-9 pr-3 py-2.5 text-sm" />
            </div>
            <select value={courseFilter} onChange={e => setCourseFilter(e.target.value)} className="border border-slate-300 rounded-lg px-3 py-2.5 text-sm bg-white max-w-[16rem]">
              <option value="">All courses</option>
              {(() => {
                const seen = new Map();
                (completedTasks || []).forEach(t => {
                  const key = cnKey(t.courseNumber);
                  if (!key || seen.has(key)) return;
                  seen.set(key, { courseNumber: t.courseNumber, label: [t.courseNumber, t.courseTitle].filter(Boolean).join(" — ") });
                });
                // Newest first (highest course number on top), same order as the rest of the app.
                return [...seen.entries()].sort((a, b) => courseNumericSort(a[1], b[1])).map(([k, v]) => <option key={k} value={k}>{v.label}</option>);
              })()}
            </select>
            <select value={mfFilter} onChange={e => setMfFilter(e.target.value)} className="border border-slate-300 rounded-lg px-3 py-2.5 text-sm bg-white">
              <option value="">All Member Federations</option>
              <option value="__none__">No MF selected</option>
              {MEMBER_FEDERATIONS.map(mf => <option key={mf.key} value={mf.key}>{mf.label}</option>)}
            </select>
          </div>
          {(() => {
            const q = searchQuery.trim().toLowerCase();
            const filtered = [...coaches]
              .sort((a, b) => a.name.localeCompare(b.name))
              .filter(c => !q || c.name.toLowerCase().split(/\s+/).some(part => part.includes(q)))
              .filter(c => !mfFilter || (mfFilter === "__none__" ? (c.memberFederations || []).length === 0 : (c.memberFederations || []).includes(mfFilter)))
              .filter(c => !courseFilter || (completedTasks || []).some(t => t.coachId === c.id && cnKey(t.courseNumber) === courseFilter));
            if (filtered.length === 0) {
              return <div className="bg-white rounded-xl border border-slate-200 p-8 text-center text-slate-500 text-sm">{q || mfFilter || courseFilter ? "No coaches match these filters." : "No coaches added yet."}</div>;
            }
            const visibleSelectedCount = filtered.filter(c => selectedCoachIds.has(c.id)).length;
            return (
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-3 flex-wrap">
                  <label className="flex items-center gap-1.5 text-xs font-medium text-slate-500 cursor-pointer">
                    <input type="checkbox" checked={filtered.length > 0 && visibleSelectedCount === filtered.length}
                      onChange={() => toggleSelectAllVisibleCoaches(filtered)} className="rounded border-slate-300" />
                    Select all ({filtered.length})
                  </label>
                  {selectedCoachIds.size > 0 && (
                    <div className="flex items-center gap-2 flex-wrap bg-indigo-50 border border-indigo-200 rounded-lg px-3 py-2">
                      <span className="text-xs font-semibold text-indigo-700">{selectedCoachIds.size} selected</span>
                      <select value={bulkCoachMfPicker} onChange={e => setBulkCoachMfPicker(e.target.value)} className="border border-indigo-300 rounded-lg px-2 py-1.5 text-xs bg-white">
                        <option value="">Choose Member Federation...</option>
                        {MEMBER_FEDERATIONS.map(mf => <option key={mf.key} value={mf.key}>{mf.label}</option>)}
                      </select>
                      <button onClick={() => applyBulkCoachMf("add")} disabled={!bulkCoachMfPicker}
                        className="text-xs font-semibold text-indigo-600 hover:text-indigo-700 disabled:text-slate-300 whitespace-nowrap">Add to Selected</button>
                      <button onClick={() => applyBulkCoachMf("replace")} disabled={!bulkCoachMfPicker}
                        className="text-xs font-semibold text-slate-600 hover:text-slate-700 disabled:text-slate-300 whitespace-nowrap">Replace Selected's MF</button>
                    </div>
                  )}
                </div>
                {bulkCoachMfMsg && <p className="text-xs font-medium text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">{bulkCoachMfMsg}</p>}
                <div className="grid sm:grid-cols-2 gap-3">
                {filtered.map(c => {
                  const obsCount = observations.filter(o => o.coachId === c.id).length;
                  return (
                    <div key={c.id} className="bg-white rounded-xl border border-slate-200 p-4 hover:border-slate-400 transition-colors">
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-start gap-2 flex-1">
                          <input type="checkbox" checked={selectedCoachIds.has(c.id)} onChange={() => toggleCoachSelected(c.id)}
                            className="mt-1 rounded border-slate-300 shrink-0" onClick={e => e.stopPropagation()} />
                          <div onClick={() => goHistory(c.id)} className="cursor-pointer flex-1">
                            <p className="font-semibold text-slate-900">{c.name}</p>
                            <p className="text-xs text-slate-500">{[c.club, c.level].filter(Boolean).join(" · ") || "No details"}</p>
                            {c.faNumber && <p className="text-xs text-slate-500">FA: {c.faNumber}</p>}
                            {idpHasContent(c.idp) && (
                              <span className="inline-block mt-1 text-xs font-medium bg-sky-50 text-sky-700 px-2 py-0.5 rounded-full">IDP on file</span>
                            )}
                            {idpHasCandidate(c.idp) && (
                              <span className="inline-block mt-1 ml-1 text-xs font-medium bg-emerald-50 text-emerald-700 px-2 py-0.5 rounded-full">Coach filled in IDP</span>
                            )}
                            {(c.memberFederations || []).length > 0 && (
                              <div className="flex gap-1 flex-wrap mt-1.5">
                                {c.memberFederations.map(key => {
                                  const mf = MEMBER_FEDERATIONS.find(m => m.key === key);
                                  return <span key={key} className="text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-indigo-50 text-indigo-700">{mf ? mf.label : key}</span>;
                                })}
                              </div>
                            )}
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <span className="text-xs font-medium bg-slate-100 text-slate-600 px-2 py-1 rounded-full">{obsCount} obs.</span>
                          <button onClick={() => idpEditingId === c.id ? closeIdpEditor() : openIdpEditor(c)}
                            className="flex items-center gap-1 text-xs font-semibold text-sky-700 border border-sky-200 px-2 py-1 rounded-md hover:bg-sky-50">
                            <FileText className="w-3.5 h-3.5" /> IDP
                            {c.idp && c.idp.candidate && c.idp.candidate.submittedAt && c.idpSeenAt !== c.idp.candidate.submittedAt && (
                              <span className="text-[10px] font-bold bg-emerald-600 text-white px-1.5 py-0.5 rounded-full">{c.idpSeenAt ? "Updated" : "New"}</span>
                            )}
                          </button>
                          {idpHasContent(c.idp) && (
                            <button onClick={() => handleDownloadIdpPdf(c)}
                              className="flex items-center gap-1 text-xs font-semibold text-slate-700 border border-slate-300 px-2 py-1 rounded-md hover:bg-slate-100">
                              <FileText className="w-3.5 h-3.5" /> PDF
                            </button>
                          )}
                          <button onClick={() => editingCoachMfId === c.id ? setEditingCoachMfId(null) : startEditCoachMf(c)}
                            className="text-xs font-semibold text-indigo-600 border border-indigo-200 px-2 py-1 rounded-md hover:bg-indigo-50 whitespace-nowrap">
                            MF
                          </button>
                          <button onClick={() => setConfirmDeleteId(c.id)} className="text-slate-500 hover:text-red-600 p-1 rounded-md hover:bg-red-50">
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                      {editingCoachMfId === c.id && (
                        <div className="mt-3 border-t border-slate-100 pt-3">
                          <p className="text-xs font-medium text-slate-500 mb-1.5">Assign to Member Federation(s) — where they did the course</p>
                          <div className="flex gap-1.5 flex-wrap mb-2">
                            {MEMBER_FEDERATIONS.map(mf => (
                              <button key={mf.key} type="button" onClick={() => toggleEditingCoachMf(mf.key)}
                                className={`text-xs font-medium px-2.5 py-1 rounded-full border transition-colors ${
                                  editingCoachMfSelection.includes(mf.key) ? "bg-indigo-50 text-indigo-700 border-indigo-200" : "bg-white text-slate-500 border-slate-200"
                                }`}>
                                {mf.label}
                              </button>
                            ))}
                          </div>
                          <div className="flex gap-2">
                            <button onClick={saveCoachMfAssignment} className="text-xs font-semibold text-indigo-600 hover:text-indigo-700">Save</button>
                            <button onClick={() => setEditingCoachMfId(null)} className="text-xs text-slate-500 hover:text-slate-700">Cancel</button>
                          </div>
                        </div>
                      )}
                      {confirmDeleteId === c.id && (
                        <div className="mt-3 flex items-center gap-2 bg-red-50 border border-red-200 rounded-lg p-2.5">
                          <p className="text-xs text-red-700 flex-1">Delete {c.name}? Their past observations will remain in History but no longer be linked to a coach profile.</p>
                          <button onClick={() => deleteCoach(c.id)} className="text-xs font-semibold text-red-700 hover:text-red-800 whitespace-nowrap">Delete</button>
                          <button onClick={() => setConfirmDeleteId(null)} className="text-xs text-slate-500 hover:text-slate-700 whitespace-nowrap">Cancel</button>
                        </div>
                      )}
                      {idpEditingId === c.id && (
                        <div className="mt-3 border border-sky-200 bg-sky-50 rounded-lg p-3 space-y-3">
                          <p className="text-sm font-semibold text-sky-900">Individual Development Plan — {c.name}</p>
                          <div className="grid sm:grid-cols-3 gap-2">
                            <input value={idpForm.yearsCoaching} onChange={e => setIdpField("yearsCoaching", e.target.value)} placeholder="Years Coaching"
                              className="border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs" />
                            <input value={idpForm.qualifications} onChange={e => setIdpField("qualifications", e.target.value)} placeholder="Qualifications"
                              className="border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs" />
                            <input value={idpForm.mentor} onChange={e => setIdpField("mentor", e.target.value)} placeholder="Mentor"
                              className="border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs" />
                          </div>
                          <div>
                            <label className="text-xs font-medium text-sky-800 mb-1 block">Strengths</label>
                            <textarea value={idpForm.strengths} onChange={e => setIdpField("strengths", e.target.value)} rows={2}
                              className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs bg-white" />
                          </div>
                          <div>
                            <label className="text-xs font-medium text-sky-800 mb-1 block">Performance Gap</label>
                            <textarea value={idpForm.performanceGap} onChange={e => setIdpField("performanceGap", e.target.value)} rows={2}
                              className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs bg-white" />
                          </div>
                          <div>
                            <label className="text-xs font-medium text-sky-800 mb-1 block">Goals / Plan (planned outcomes — links to Key Outcomes Focus)</label>
                            <textarea value={idpForm.goalsPlan} onChange={e => setIdpField("goalsPlan", e.target.value)} rows={3}
                              className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs bg-white" />
                          </div>
                          <CetIdpNoteFields form={idpForm} setNote={setIdpNote} />
                          <div>
                            <label className="text-xs font-medium text-sky-800 mb-1 block">Upload IDP document (.docx or .pdf, optional)</label>
                            {idpForm.fileName ? (
                              <div className="flex items-center justify-between border border-slate-300 rounded-lg px-2.5 py-1.5 bg-white">
                                <span className="text-xs text-slate-600 truncate">{idpForm.fileName}</span>
                                <button onClick={removeIdpFile} className="text-xs font-semibold text-red-600 hover:text-red-700 shrink-0 ml-2">Remove</button>
                              </div>
                            ) : (
                              <input type="file" accept=".docx,.pdf" onChange={handleIdpFile}
                                className="block w-full text-xs text-slate-600 border border-slate-300 rounded-lg px-2.5 py-1.5 file:mr-2 file:py-1 file:px-2 file:rounded-md file:border-0 file:bg-slate-100 file:text-slate-700 file:text-xs" />
                            )}
                            <p className="text-xs text-slate-500 mt-1">Upload a Word file or a text-based PDF (not a scan or photo). Please don't attach the assessment rubric — only the coach's own notes are kept.</p>
                            {idpParsing && <p className="text-xs text-slate-500 mt-1 flex items-center gap-1.5"><Loader2 className="w-3 h-3 animate-spin" /> Reading document...</p>}
                            {idpError && <p className="text-xs text-red-600 mt-1">{idpError}</p>}
                            {idpForm.fileText && (
                              <p className="text-xs text-slate-500 mt-1">Extracted text will show alongside this coach's IDP when starting a new observation. Copy the relevant part into Goals/Plan above if you want it to auto-link.</p>
                            )}
                          </div>
                          <div className="rounded-lg border border-slate-200 bg-white p-3 space-y-2">
                            <p className="text-xs font-semibold text-slate-800">Share with the coach</p>
                            <p className="text-xs text-slate-500">Send the coach a private link so they can fill in their own Strengths, Performance Gap and Goals/Plan. What they write shows up here and in their observations.</p>
                            {!idpLink && <p className="text-xs text-slate-500 flex items-center gap-1.5"><Loader2 className="w-3 h-3 animate-spin" /> Checking…</p>}
                            {idpLink && idpLink.unavailable && <p className="text-xs text-amber-700">IDP links are not set up yet. Run the IDP links migration in Supabase first.</p>}
                            {idpLink && !idpLink.unavailable && idpLink.active && (
                              <div className="space-y-1.5">
                                <div className="flex gap-2">
                                  <input readOnly value={idpLink.url} onFocus={e => e.target.select()} className="flex-1 min-w-0 text-xs border border-slate-300 rounded-md px-2 py-1.5 bg-slate-50" />
                                  <button onClick={() => copyIdpLink(idpLink.url)} className="text-xs font-semibold bg-slate-900 text-white px-3 py-1.5 rounded-md">{idpLinkCopied ? "Copied" : "Copy link"}</button>
                                </div>
                                <p className="text-xs text-slate-500">
                                  {idpLink.submittedAt ? "Coach filled it in on " + new Date(idpLink.submittedAt).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) + ". " : "Not filled in yet. "}
                                  Link works until {new Date(idpLink.expiresAt).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}.
                                </p>
                                <button onClick={() => stopIdpLink(c)} disabled={idpLinkBusy} className="text-xs font-medium text-red-600 hover:underline">Turn link off</button>
                              </div>
                            )}
                            {idpLink && !idpLink.unavailable && !idpLink.active && (
                              <button onClick={() => makeIdpLink(c)} disabled={idpLinkBusy} className="text-xs font-semibold bg-sky-700 text-white px-3 py-1.5 rounded-md disabled:opacity-60">{idpLinkBusy ? "Making link…" : "Create link for the coach"}</button>
                            )}
                            {idpLinkError && <p className="text-xs text-red-600">{idpLinkError}</p>}
                            <CoachOwnAnswers idp={c.idp} />
                            {idpHasCandidate(c.idp) && (
                              <button onClick={() => useCoachAnswers(c)} className="text-xs font-semibold text-emerald-700 border border-emerald-300 px-2.5 py-1 rounded-md hover:bg-emerald-50">Copy their answers into the fields above</button>
                            )}
                          </div>
                          <div className="flex gap-2">
                            <button onClick={saveIdp} className="bg-slate-900 text-white px-3 py-1.5 rounded-lg text-xs font-semibold">Save IDP</button>
                            <button onClick={closeIdpEditor} className="px-3 py-1.5 rounded-lg text-xs font-medium text-slate-500">Cancel</button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
              </div>
            );
          })()}
        </>
      )}
    </div>
  );
}

function CetTab({ educators, saveEducators, observations, adminSettings, adminLockouts, recordAdminAttempt, goHistoryForCet, session, completedTasks }) {
  const [showForm, setShowForm] = useState(false);
  const [name, setName] = useState("");
  const [org, setOrg] = useState("");
  const [levelOption, setLevelOption] = useState("");
  const [level, setLevel] = useState("");
  const [cetMfSelection, setCetMfSelection] = useState([]);
  const [showUpload, setShowUpload] = useState(false);
  const [parsedRows, setParsedRows] = useState(null);
  const [uploadError, setUploadError] = useState(null);
  const [parsing, setParsing] = useState(false);
  const [includeDuplicates, setIncludeDuplicates] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [mfFilter, setMfFilter] = useState("");
  const [confirmDeleteId, setConfirmDeleteId] = useState(null);
  const [editingMfId, setEditingMfId] = useState(null);
  const [editingMfSelection, setEditingMfSelection] = useState([]);
  // Course access (who may see which courses) — Full Admin, MF Admin and MF
  // Coordinator only, and only inside their own federation(s).
  const [editingAccessId, setEditingAccessId] = useState(null);
  const [accessCoordMfs, setAccessCoordMfs] = useState([]);
  const [accessCourses, setAccessCourses] = useState([]);
  // Grants live on the server; reading and changing them needs the admin's PIN.
  const [accessPin, setAccessPin] = useState("");
  const [accessCreds, setAccessCreds] = useState(null);
  const [accessGrants, setAccessGrants] = useState({});
  const [accessError, setAccessError] = useState("");
  const [accessBusy, setAccessBusy] = useState(false);
  const grantTier = session && session.kind === "admin" ? session.tier : "";
  const canGrantAccess = grantTier === "master" || grantTier === "lead" || grantTier === "coordinator";
  const grantMfs = grantTier === "master" ? MEMBER_FEDERATIONS.map(m => m.key) : (session && session.memberFederations) || [];
  const coursesByMf = (() => {
    const out = {};
    (completedTasks || []).forEach(t => {
      const cn = (t.courseNumber || "").trim();
      const mf = t.memberFederation || DEFAULT_MEMBER_FEDERATION;
      if (!cn || !grantMfs.includes(mf)) return;
      out[mf] = out[mf] || {};
      if (!out[mf][cnKey(cn)]) out[mf][cnKey(cn)] = cn;
    });
    return Object.fromEntries(Object.entries(out).map(([mf, m]) => [mf, Object.values(m).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))]));
  })();
  function loadAccessFor(id, grants) {
    const g = (grants || {})[id] || {};
    setAccessCoordMfs(g.coordinatorMfs || []);
    setAccessCourses(g.assignedCourseNumbers || []);
  }
  function startEditAccess(cet) {
    setEditingAccessId(cet.id);
    setAccessError("");
    if (accessCreds) loadAccessFor(cet.id, accessGrants);
    else { setAccessCoordMfs([]); setAccessCourses([]); }
  }
  async function unlockAccess() {
    if (!session || !accessPin) return;
    setAccessBusy(true); setAccessError("");
    try {
      const creds = { name: session.name, pin: accessPin };
      const grants = await postCetAccess(creds, { action: "list" });
      setAccessCreds(creds); setAccessGrants(grants); setAccessPin("");
      loadAccessFor(editingAccessId, grants);
    } catch (e) { setAccessError(e.message || "Could not unlock."); }
    setAccessBusy(false);
  }
  function toggleAccessMf(mf) {
    setAccessCoordMfs(prev => prev.includes(mf) ? prev.filter(k => k !== mf) : [...prev, mf]);
  }
  function toggleAccessCourse(cn) {
    setAccessCourses(prev => prev.some(n => cnEq(n, cn)) ? prev.filter(n => !cnEq(n, cn)) : [...prev, cn]);
  }
  const [issuedPin, setIssuedPin] = useState(null);
  async function issueCetPin(cet) {
    if (!accessCreds) return;
    if (!window.confirm(`Issue a new PIN for ${cet.name}? Any existing PIN stops working straight away.`)) return;
    setAccessBusy(true); setAccessError(""); setIssuedPin(null);
    try {
      const res = await fetch("/api/admin/cet-pins", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: accessCreds.name, pin: accessCreds.pin, action: "set", cetId: cet.id, cetName: cet.name }) });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(j.error || "Could not issue a PIN.");
      setIssuedPin({ cetId: cet.id, pin: j.pin });
    } catch (e) { setAccessError(e.message || "Could not issue a PIN."); }
    setAccessBusy(false);
  }
  async function saveAccess() {
    if (!accessCreds) return;
    setAccessBusy(true); setAccessError("");
    try {
      // The server re-checks who you are and trims anything outside your federation(s).
      const grants = await postCetAccess(accessCreds, { cetId: editingAccessId, assignedCourseNumbers: accessCourses, coordinatorMfs: accessCoordMfs });
      setAccessGrants(grants);
      setEditingAccessId(null);
    } catch (e) { setAccessError(e.message || "Could not save course access."); }
    setAccessBusy(false);
  }
  const [editingDetailsId, setEditingDetailsId] = useState(null);
  const [editingDetailsClub, setEditingDetailsClub] = useState("");
  const [editingDetailsLevelOption, setEditingDetailsLevelOption] = useState("");
  const [editingDetailsLevel, setEditingDetailsLevel] = useState("");
  const [editingPresentLevel, setEditingPresentLevel] = useState("");
  const [editingWwccNumber, setEditingWwccNumber] = useState("");
  const [editingWwccExpiry, setEditingWwccExpiry] = useState("");
  const [editingFirstAidExpiry, setEditingFirstAidExpiry] = useState("");
  const [selectedCetIds, setSelectedCetIds] = useState(() => new Set());
  const [bulkMfPicker, setBulkMfPicker] = useState("");
  const [bulkMfMsg, setBulkMfMsg] = useState("");

  function startEditDetails(cet) {
    setEditingDetailsId(cet.id);
    setEditingDetailsClub(cet.club || "");
    setEditingDetailsLevelOption(cet.level ? (COACH_LEVEL_OPTIONS.includes(cet.level) ? cet.level : "__other__") : "");
    setEditingDetailsLevel(cet.level && !COACH_LEVEL_OPTIONS.includes(cet.level) ? cet.level : "");
    setEditingPresentLevel(cet.presentLevel || "");
    setEditingWwccNumber(cet.wwccNumber || "");
    setEditingWwccExpiry(cet.wwccExpiry || "");
    setEditingFirstAidExpiry(cet.firstAidExpiry || "");
  }

  function handleEditDetailsLevelOptionChange(value) {
    setEditingDetailsLevelOption(value);
    setEditingDetailsLevel(value === "__other__" ? "" : value);
  }

  function saveEditDetails() {
    const finalLevel = editingDetailsLevelOption === "__other__" ? editingDetailsLevel.trim() : editingDetailsLevelOption;
    saveEducators(educators.map(c => c.id === editingDetailsId ? { ...c, club: editingDetailsClub.trim(), level: finalLevel, presentLevel: editingPresentLevel, wwccNumber: editingWwccNumber.trim(), wwccExpiry: editingWwccExpiry, firstAidExpiry: editingFirstAidExpiry } : c));
    setEditingDetailsId(null);
  }

  function toggleCetSelected(id) {
    setSelectedCetIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }

  function toggleSelectAllVisible(list) {
    const ids = list.map(c => c.id);
    const allSelected = ids.every(id => selectedCetIds.has(id));
    setSelectedCetIds(prev => {
      const next = new Set(prev);
      ids.forEach(id => { if (allSelected) next.delete(id); else next.add(id); });
      return next;
    });
  }

  function applyBulkMf(mode) {
    // mode: "add" merges the picked MF onto whatever each selected CET
    // already has; "replace" overwrites their assignment with just this MF.
    if (!bulkMfPicker || selectedCetIds.size === 0) return;
    saveEducators(educators.map(c => {
      if (!selectedCetIds.has(c.id)) return c;
      const current = c.memberFederations || [];
      const next = mode === "replace" ? [bulkMfPicker] : [...new Set([...current, bulkMfPicker])];
      return { ...c, memberFederations: next };
    }));
    const mfLabel = (MEMBER_FEDERATIONS.find(m => m.key === bulkMfPicker) || {}).label || bulkMfPicker;
    setBulkMfMsg(`${mode === "replace" ? "Set" : "Added"} ${mfLabel} for ${selectedCetIds.size} CET${selectedCetIds.size === 1 ? "" : "s"}.`);
    setSelectedCetIds(new Set());
    setBulkMfPicker("");
  }

  function toggleCetMf(key) {
    setCetMfSelection(prev => prev.includes(key) ? prev.filter(k => k !== key) : [...prev, key]);
  }

  function startEditMf(cet) {
    setEditingMfId(cet.id);
    setEditingMfSelection(cet.memberFederations || []);
  }

  function toggleEditingMf(key) {
    setEditingMfSelection(prev => prev.includes(key) ? prev.filter(k => k !== key) : [...prev, key]);
  }

  function saveMfAssignment() {
    saveEducators(educators.map(c => c.id === editingMfId ? { ...c, memberFederations: editingMfSelection } : c));
    setEditingMfId(null);
    setEditingMfSelection([]);
  }

  // Duplicate detection & merge — CETs are referenced by name string
  // everywhere (observations.coachEducatorName, completedTasks.cet), not
  // by id, so merging never needs to reassign anything: whichever profile
  // survives already covers every observation and completed-task record
  // with that name. Just combine details and remove the redundant one(s).
  const [showDuplicates, setShowDuplicates] = useState(false);
  const [mergeAuthName, setMergeAuthName] = useState("");
  const [mergeAuthPin, setMergeAuthPin] = useState("");
  const [mergeAuthed, setMergeAuthed] = useState(false);
  const [mergeAuthMatch, setMergeAuthMatch] = useState(null);
  const [mergeAuthError, setMergeAuthError] = useState(false);
  const [mergeAuthScopeError, setMergeAuthScopeError] = useState("");
  const [mergingKey, setMergingKey] = useState(null);
  const [mergeResultMsg, setMergeResultMsg] = useState("");

  const allDuplicateGroups = (() => {
    const byName = {};
    educators.forEach(c => {
      const key = (c.name || "").trim().toLowerCase();
      if (!key) return;
      if (!byName[key]) byName[key] = [];
      byName[key].push(c);
    });
    return Object.values(byName).filter(g => g.length > 1).sort((a, b) => a[0].name.localeCompare(b[0].name));
  })();

  // A Federation Admin only sees/acts on groups where at least one profile
  // is already tagged to one of their own Member Federation(s) — Master
  // sees and can merge every group.
  const duplicateGroups = (!mergeAuthed || isMasterAdmin(mergeAuthMatch))
    ? allDuplicateGroups
    : allDuplicateGroups.filter(g => g.some(c => (c.memberFederations || []).some(mf => (mergeAuthMatch.memberFederations || []).includes(mf))));

  function cetCompletenessScore(c) {
    let score = 0;
    if ((c.club || "").trim()) score++;
    if ((c.level || "").trim()) score++;
    return score;
  }

  async function handleMergeAuth() {
    if (isLockedOut(adminLockouts, mergeAuthName)) {
      setMergeAuthError(true);
      return;
    }
    const { match } = await verifyAdmin(mergeAuthName, mergeAuthPin, "Merge records");
    if (!match) {
      setMergeAuthError(true);
      return;
    }
    if (isCourseAdmin(match)) {
      setMergeAuthError(false);
      setMergeAuthScopeError("Course Admins can't merge duplicate CETs — this needs an MF Admin (TD/CEM) or Full Admin.");
      return;
    }
    if (isCoordinatorAdmin(match)) {
      setMergeAuthError(false);
      setMergeAuthScopeError("MF Coordinators can't merge duplicate CETs — this needs an MF Admin (TD/CEM) or Full Admin.");
      return;
    }
    setMergeAuthed(true);
    setMergeAuthMatch(match);
    setMergeAuthError(false);
  }

  async function mergeGroup(group) {
    const groupKey = group.map(c => c.id).join(",");
    setMergingKey(groupKey);
    setMergeResultMsg("");
    try {
      const sorted = [...group].sort((a, b) => cetCompletenessScore(b) - cetCompletenessScore(a));
      const canonical = sorted[0];
      const duplicateIds = new Set(sorted.slice(1).map(d => d.id));
      const mergedClub = (canonical.club || "").trim() || sorted.slice(1).map(d => (d.club || "").trim()).find(Boolean) || "";
      const mergedLevel = (canonical.level || "").trim() || sorted.slice(1).map(d => (d.level || "").trim()).find(Boolean) || "";
      const mergedMfs = [...new Set([...(canonical.memberFederations || []), ...sorted.slice(1).flatMap(d => d.memberFederations || [])])];
      const firstOf = (k) => (canonical[k] || "") || sorted.slice(1).map(d => d[k] || "").find(Boolean) || "";
      const updatedCanonical = { ...canonical, club: mergedClub, level: mergedLevel, memberFederations: mergedMfs, wwccNumber: firstOf("wwccNumber"), wwccExpiry: firstOf("wwccExpiry"), firstAidExpiry: firstOf("firstAidExpiry") };
      const nextEducators = educators.filter(c => !duplicateIds.has(c.id)).map(c => c.id === canonical.id ? updatedCanonical : c);
      await saveEducators(nextEducators);
      setMergeResultMsg(`Merged ${group.length} profiles for "${canonical.name}" into one.`);
    } catch (e) {
      setMergeResultMsg("Something went wrong merging that group — nothing was changed. Try again.");
    }
    setMergingKey(null);
  }


  function handleLevelOptionChange(value) {
    setLevelOption(value);
    setLevel(value === "__other__" ? "" : value);
  }

  function addCet() {
    if (!name.trim()) return;
    const newCet = { id: uid(), name: tidyPersonName(name), club: tidyCourseText(org), level: level.trim(), memberFederations: cetMfSelection };
    saveEducators([...educators, newCet]);
    setName(""); setOrg(""); setLevel(""); setLevelOption(""); setCetMfSelection([]); setShowForm(false);
  }

  function matchKey(name, club) {
    return `${(name || "").trim().toLowerCase()}__${(club || "").trim().toLowerCase()}`;
  }

  function normalizeRows(rows) {
    if (!rows.length) return [];
    const headers = Object.keys(rows[0]);
    const nameHeader = guessNameHeader(headers);
    const existingKeys = new Set(educators.map(c => matchKey(c.name, c.club)));
    const seenInFile = new Set();
    return rows
      .map(r => {
        const obj = {};
        Object.keys(r).forEach(k => { obj[k.trim().toLowerCase()] = r[k]; });
        const name = (r[nameHeader] || obj.name || obj["tutor name"] || obj["cet name"] || "").toString().trim();
        const club = (obj.club || obj.team || obj.organisation || obj["club / team"] || obj["club / organisation"] || "").toString().trim();
        const level = (obj.level || obj["coaching level"] || "").toString().trim();
        return { name, club, level };
      })
      .filter(r => r.name.length > 0)
      .map(r => {
        const key = matchKey(r.name, r.club);
        const isDuplicate = existingKeys.has(key) || seenInFile.has(key);
        seenInFile.add(key);
        return { ...r, isDuplicate };
      });
  }

  function handleFile(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadError(null);
    setParsedRows(null);
    setParsing(true);
    const isCsv = /\.csv$/i.test(file.name);

    if (isCsv) {
      const reader = new FileReader();
      reader.onload = (ev) => {
        try {
          const result = Papa.parse(ev.target.result, {
            header: true, skipEmptyLines: true, dynamicTyping: false, delimitersToGuess: [",", ";", "\t"],
          });
          const rows = normalizeRows(result.data || []);
          if (rows.length === 0) setUploadError("Couldn't find any names in this file. It auto-detects columns like 'Name', 'Full Name', 'CET Name', 'Tutor Name', or 'Educator' — if none of those are present, try renaming the column to 'Name'.");
          setParsedRows(rows);
        } catch (err) {
          setUploadError("Could not parse this CSV file.");
        }
        setParsing(false);
      };
      reader.onerror = () => { setUploadError("Could not read this file."); setParsing(false); };
      reader.readAsText(file);
    } else {
      setUploadError("Please upload a .csv file.");
      setParsing(false);
    }
  }

  function confirmImport() {
    if (!parsedRows || parsedRows.length === 0) return;
    const rowsToImport = includeDuplicates ? parsedRows : parsedRows.filter(r => !r.isDuplicate);
    if (rowsToImport.length === 0) return;
    const newCets = rowsToImport.map(r => ({ id: uid(), name: r.name, club: r.club, level: r.level }));
    saveEducators([...educators, ...newCets]);
    setShowUpload(false); setParsedRows(null); setUploadError(null); setIncludeDuplicates(false);
  }

  function cancelUpload() {
    setShowUpload(false); setParsedRows(null); setUploadError(null); setIncludeDuplicates(false);
  }

  function deleteCet(id) {
    saveEducators(educators.filter(c => c.id !== id));
    setConfirmDeleteId(null);
  }

  return (
    <div className="space-y-4">
      <div className="space-y-1">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <h2 className="text-xl font-bold text-slate-900">Coach Education Tutors (CETs)</h2>
          <div className="flex gap-2">
            <button onClick={() => downloadCsv(educators, "cets.csv")} disabled={educators.length === 0}
              className="flex items-center gap-1.5 text-sm font-semibold text-slate-700 border border-slate-300 px-3 py-2 rounded-lg hover:bg-slate-100 disabled:opacity-40 disabled:hover:bg-white">
              <FileText className="w-4 h-4" /> Export CSV
            </button>
            <button onClick={() => { setShowUpload(s => !s); setShowForm(false); }} className="flex items-center gap-1.5 text-sm font-semibold text-slate-700 border border-slate-300 px-3 py-2 rounded-lg hover:bg-slate-100">
              <Upload className="w-4 h-4" /> Bulk Upload
            </button>
            <button onClick={() => { setShowForm(s => !s); setShowUpload(false); }} className="flex items-center gap-1.5 text-sm font-semibold text-slate-700 border border-slate-300 px-3 py-2 rounded-lg hover:bg-slate-100">
              <Plus className="w-4 h-4" /> Add CET
            </button>
            {duplicateGroups.length > 0 && (
              <button onClick={() => setShowDuplicates(s => !s)} className="flex items-center gap-1.5 text-sm font-semibold text-amber-700 border border-amber-300 px-3 py-2 rounded-lg hover:bg-amber-50">
                <AlertCircle className="w-4 h-4" /> {duplicateGroups.length} Duplicate{duplicateGroups.length === 1 ? "" : "s"} Found
              </button>
            )}
          </div>
        </div>
        <p className="text-sm text-slate-500">The CET library used for the Coach Education Tutor dropdown in New Observation.</p>
      </div>

      {showDuplicates && duplicateGroups.length > 0 && (
        <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 space-y-3">
          <p className="text-sm font-semibold text-amber-900">Duplicate CETs</p>
          <p className="text-xs text-amber-700">Same name found on more than one profile — usually from importing data twice under different IDs. Since observations and completed tasks reference CETs by name, merging just combines details and removes the redundant profile — nothing else needs updating.</p>

          {!mergeAuthed ? (
            <div className="space-y-2 pt-1">
              <p className="text-xs text-amber-700">Enter an admin name and PIN to merge duplicates.</p>
              <div className="grid sm:grid-cols-2 gap-2">
                <input value={mergeAuthName} onChange={e => { setMergeAuthName(e.target.value); setMergeAuthError(false); }} placeholder="Admin name"
                  className={`border rounded-lg px-3 py-2 text-sm ${mergeAuthError ? "border-red-400" : "border-amber-300"}`} />
                <input type="password" inputMode="numeric" maxLength={6} value={mergeAuthPin}
                  onChange={e => { setMergeAuthPin(e.target.value.replace(/\D/g, "").slice(0, 6)); setMergeAuthError(false); }} placeholder="Admin PIN"
                    onKeyDown={e => { if (e.key === "Enter") handleMergeAuth(); }}
                  className={`border rounded-lg px-3 py-2 text-sm text-center tracking-widest ${mergeAuthError ? "border-red-400" : "border-amber-300"}`} />
              </div>
              <button onClick={handleMergeAuth} className="bg-amber-600 text-white px-4 py-2 rounded-lg text-sm font-semibold hover:bg-amber-700">Unlock</button>
              {mergeAuthError && (
                <p className="text-xs text-red-600">
                  {isLockedOut(adminLockouts, mergeAuthName)
                    ? `Too many incorrect attempts — locked for ${lockoutRemainingMinutes(adminLockouts, mergeAuthName)} more minute${lockoutRemainingMinutes(adminLockouts, mergeAuthName) === 1 ? "" : "s"}.`
                    : "Incorrect admin name or PIN."}
                </p>
              )}
              {mergeAuthScopeError && <p className="text-xs text-red-600">{mergeAuthScopeError}</p>}
            </div>
          ) : (
            <div className="space-y-2">
              {mergeResultMsg && <p className="text-xs font-medium text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">{mergeResultMsg}</p>}
              {duplicateGroups.length === 0 && (
                <p className="text-xs text-amber-700">No duplicate CETs found for your Member Federation(s).</p>
              )}
              {duplicateGroups.map(group => {
                const groupKey = group.map(c => c.id).join(",");
                const combinedObsCount = observations.filter(o => (o.coachEducatorName || "").toLowerCase() === group[0].name.trim().toLowerCase()).length;
                return (
                  <div key={groupKey} className="bg-white rounded-lg border border-amber-200 p-3">
                    <div className="flex items-center justify-between gap-3 mb-2">
                      <p className="text-sm font-semibold text-slate-800">{group[0].name} <span className="text-xs font-normal text-slate-500">({group.length} profiles · {combinedObsCount} total obs.)</span></p>
                      <button onClick={() => mergeGroup(group)} disabled={mergingKey === groupKey}
                        className="flex items-center gap-1.5 text-xs font-semibold text-white bg-amber-600 px-3 py-1.5 rounded-lg hover:bg-amber-700 disabled:bg-slate-300 whitespace-nowrap">
                        {mergingKey === groupKey ? "Merging..." : "Merge into One"}
                      </button>
                    </div>
                    <div className="grid sm:grid-cols-2 gap-2">
                      {group.map(c => (
                        <div key={c.id} className="text-xs text-slate-500 bg-slate-50 rounded-md px-2.5 py-1.5">
                          <p className="text-slate-700 font-medium">{[c.club, c.level].filter(Boolean).join(" · ") || "No details"}</p>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {showUpload && (
        <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
          <div>
            <p className="text-sm font-semibold text-slate-800 mb-1">Bulk upload CETs</p>
            <p className="text-xs text-slate-500">Upload a .csv file with columns for Name (required), Club/Organisation, and Level.</p>
          </div>
          <input type="file" accept=".csv" onChange={handleFile}
            className="block w-full text-sm text-slate-600 border border-slate-300 rounded-lg px-3 py-2 file:mr-3 file:py-1 file:px-3 file:rounded-md file:border-0 file:bg-slate-100 file:text-slate-700 file:text-sm" />

          {parsing && <p className="text-sm text-slate-500 flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin" /> Reading file...</p>}

          {uploadError && (
            <div className="bg-red-50 border border-red-200 text-red-700 text-sm rounded-lg px-3 py-2 flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" /> {uploadError}
            </div>
          )}

          {parsedRows && parsedRows.length > 0 && (() => {
            const dupCount = parsedRows.filter(r => r.isDuplicate).length;
            const newCount = parsedRows.length - dupCount;
            const importCount = includeDuplicates ? parsedRows.length : newCount;
            return (
              <div className="space-y-2">
                <p className="text-sm font-medium text-slate-700">
                  Found {newCount} new CET{newCount === 1 ? "" : "s"}
                  {dupCount > 0 && <span className="text-amber-600"> · {dupCount} possible duplicate{dupCount === 1 ? "" : "s"} (matched by name + club)</span>}
                </p>
                <div className="max-h-48 overflow-y-auto border border-slate-200 rounded-lg divide-y divide-slate-100">
                  {parsedRows.map((r, i) => (
                    <div key={i} className="px-3 py-2 text-sm flex items-center justify-between gap-2">
                      <span className="flex items-center gap-2">
                        <span className="font-medium text-slate-800">{r.name}</span>
                        {r.isDuplicate && <span className="text-xs font-medium bg-amber-100 text-amber-700 px-1.5 py-0.5 rounded-full">Duplicate</span>}
                      </span>
                      <span className="text-xs text-slate-500">{[r.club, r.level].filter(Boolean).join(" · ") || "—"}</span>
                    </div>
                  ))}
                </div>
                {dupCount > 0 && (
                  <label className="flex items-center gap-2 text-sm text-slate-600 cursor-pointer">
                    <input type="checkbox" checked={includeDuplicates} onChange={e => setIncludeDuplicates(e.target.checked)} className="rounded border-slate-300" />
                    Import duplicates anyway
                  </label>
                )}
                <div className="flex gap-2">
                  <button onClick={confirmImport} disabled={importCount === 0}
                    className="bg-slate-900 text-white px-4 py-2 rounded-lg text-sm font-semibold disabled:bg-slate-300">
                    Import {importCount} CET{importCount === 1 ? "" : "s"}
                  </button>
                  <button onClick={cancelUpload} className="px-4 py-2 rounded-lg text-sm font-medium text-slate-500">Cancel</button>
                </div>
              </div>
            );
          })()}
        </div>
      )}

      {showForm && (
        <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
          <div className="grid grid-cols-3 gap-3">
            <input value={name} onChange={e => setName(e.target.value)} placeholder="CET name" className="border border-slate-300 rounded-lg px-3 py-2 text-sm" />
            <input value={org} onChange={e => setOrg(e.target.value)} placeholder="Club / Organisation" className="border border-slate-300 rounded-lg px-3 py-2 text-sm" />
            <AccreditationLevelSelect value={levelOption} onChange={handleLevelOptionChange} placeholder="Select coaching level..." />
          </div>
          {levelOption === "__other__" && (
            <input value={level} onChange={e => setLevel(e.target.value)} placeholder="Custom coaching level" className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm" />
          )}
          <div>
            <p className="text-xs font-medium text-slate-500 mb-1.5">Member Federation(s)</p>
            <div className="flex gap-1.5 flex-wrap">
              {MEMBER_FEDERATIONS.map(mf => (
                <button key={mf.key} type="button" onClick={() => toggleCetMf(mf.key)}
                  className={`text-xs font-medium px-2.5 py-1 rounded-full border transition-colors ${
                    cetMfSelection.includes(mf.key) ? "bg-indigo-50 text-indigo-700 border-indigo-200" : "bg-white text-slate-500 border-slate-200"
                  }`}>
                  {mf.label}
                </button>
              ))}
            </div>
          </div>
          <div className="flex gap-2">
            <button onClick={addCet} className="bg-slate-900 text-white px-4 py-2 rounded-lg text-sm font-semibold">Save CET</button>
            <button onClick={() => setShowForm(false)} className="px-4 py-2 rounded-lg text-sm font-medium text-slate-500">Cancel</button>
          </div>
        </div>
      )}

      {educators.length === 0 ? (
        <div className="bg-white rounded-xl border border-slate-200 p-8 text-center text-slate-500 text-sm">No CETs added yet.</div>
      ) : (
        <>
          <div className="flex gap-2">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
              <input value={searchQuery} onChange={e => setSearchQuery(e.target.value)} placeholder="Search by first or last name..."
                className="w-full border border-slate-300 rounded-lg pl-9 pr-3 py-2.5 text-sm" />
            </div>
            <select value={mfFilter} onChange={e => setMfFilter(e.target.value)} className="border border-slate-300 rounded-lg px-3 py-2.5 text-sm bg-white">
              <option value="">All Member Federations</option>
              {MEMBER_FEDERATIONS.map(mf => <option key={mf.key} value={mf.key}>{mf.label}</option>)}
            </select>
          </div>
          {(() => {
            const q = searchQuery.trim().toLowerCase();
            const filtered = [...educators]
              .sort((a, b) => a.name.localeCompare(b.name))
              .filter(c => !q || c.name.toLowerCase().split(/\s+/).some(part => part.includes(q)))
              .filter(c => !mfFilter || (c.memberFederations || []).includes(mfFilter));
            if (filtered.length === 0) {
              return <div className="bg-white rounded-xl border border-slate-200 p-8 text-center text-slate-500 text-sm">{q || mfFilter ? "No CETs match these filters." : "No CETs added yet."}</div>;
            }
            const visibleSelectedCount = filtered.filter(c => selectedCetIds.has(c.id)).length;
            return (
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-3 flex-wrap">
                  <label className="flex items-center gap-1.5 text-xs font-medium text-slate-500 cursor-pointer">
                    <input type="checkbox" checked={filtered.length > 0 && visibleSelectedCount === filtered.length}
                      onChange={() => toggleSelectAllVisible(filtered)} className="rounded border-slate-300" />
                    Select all ({filtered.length})
                  </label>
                  {selectedCetIds.size > 0 && (
                    <div className="flex items-center gap-2 flex-wrap bg-indigo-50 border border-indigo-200 rounded-lg px-3 py-2">
                      <span className="text-xs font-semibold text-indigo-700">{selectedCetIds.size} selected</span>
                      <select value={bulkMfPicker} onChange={e => setBulkMfPicker(e.target.value)} className="border border-indigo-300 rounded-lg px-2 py-1.5 text-xs bg-white">
                        <option value="">Choose Member Federation...</option>
                        {MEMBER_FEDERATIONS.map(mf => <option key={mf.key} value={mf.key}>{mf.label}</option>)}
                      </select>
                      <button onClick={() => applyBulkMf("add")} disabled={!bulkMfPicker}
                        className="text-xs font-semibold text-indigo-600 hover:text-indigo-700 disabled:text-slate-300 whitespace-nowrap">Add to Selected</button>
                      <button onClick={() => applyBulkMf("replace")} disabled={!bulkMfPicker}
                        className="text-xs font-semibold text-slate-600 hover:text-slate-700 disabled:text-slate-300 whitespace-nowrap">Replace Selected's MF</button>
                    </div>
                  )}
                </div>
                {bulkMfMsg && <p className="text-xs font-medium text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">{bulkMfMsg}</p>}
                <div className="grid sm:grid-cols-2 gap-3">
                {filtered.map(c => {
                  const obsCount = observations.filter(o => (o.coachEducatorName || "").toLowerCase() === c.name.toLowerCase()).length;
                  return (
                    <div key={c.id} className="bg-white rounded-xl border border-slate-200 p-4 hover:border-slate-400 transition-colors">
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-start gap-2 flex-1">
                          <input type="checkbox" checked={selectedCetIds.has(c.id)} onChange={() => toggleCetSelected(c.id)}
                            className="rounded border-slate-300 mt-1 shrink-0" />
                          <div className="flex-1">
                            <p className="font-semibold text-slate-900">{c.name} <span className="font-normal text-slate-500">{cetCountText(c.name).slice(c.name.trim().length)}</span> <CetLevelPill name={c.name} /></p>
                            <p className="text-xs text-slate-500">{[c.club, c.level].filter(Boolean).join(" · ") || "No details"}</p>
                            {(c.memberFederations || []).length > 0 && (
                              <div className="flex gap-1 flex-wrap mt-1.5">
                                {c.memberFederations.map(key => {
                                  const mf = MEMBER_FEDERATIONS.find(m => m.key === key);
                                  return <span key={key} className="text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-indigo-50 text-indigo-700">{mf ? mf.label : key}</span>;
                                })}
                              </div>
                          )}
                            <div className="flex gap-1 flex-wrap mt-1.5">
                              <ExpiryChip label="WWCC" iso={c.wwccExpiry} />
                              <ExpiryChip label="First Aid" iso={c.firstAidExpiry} />
                              {c.wwccNumber && <span className="text-[10px] text-slate-500 px-1 py-0.5">WWCC no. {c.wwccNumber}</span>}
                            </div>
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          {goHistoryForCet ? (
                            <button onClick={() => goHistoryForCet(c.name)}
                              className="text-xs font-medium bg-slate-100 text-slate-600 px-2 py-1 rounded-full hover:bg-indigo-100 hover:text-indigo-700 transition-colors">
                              {obsCount} obs.
                            </button>
                          ) : (
                            <span className="text-xs font-medium bg-slate-100 text-slate-600 px-2 py-1 rounded-full">{obsCount} obs.</span>
                          )}
                          <button onClick={() => editingDetailsId === c.id ? setEditingDetailsId(null) : startEditDetails(c)}
                            className="text-xs font-semibold text-slate-600 border border-slate-300 px-2 py-1 rounded-md hover:bg-slate-100 whitespace-nowrap">
                            Edit
                          </button>
                          <button onClick={() => editingMfId === c.id ? setEditingMfId(null) : startEditMf(c)}
                            className="text-xs font-semibold text-indigo-600 border border-indigo-200 px-2 py-1 rounded-md hover:bg-indigo-50 whitespace-nowrap">
                            MF
                          </button>
                          {canGrantAccess && (
                            <button onClick={() => editingAccessId === c.id ? setEditingAccessId(null) : startEditAccess(c)}
                              className="text-xs font-semibold text-violet-600 border border-violet-200 px-2 py-1 rounded-md hover:bg-violet-50 whitespace-nowrap">
                              Course access
                            </button>
                          )}
                          <button onClick={() => setConfirmDeleteId(c.id)} className="text-slate-500 hover:text-red-600 p-1 rounded-md hover:bg-red-50">
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                      {editingDetailsId === c.id && (
                        <div className="mt-3 border-t border-slate-100 pt-3 space-y-2">
                          <p className="text-xs font-medium text-slate-500 mb-1">Details</p>
                          <input value={editingDetailsClub} onChange={e => setEditingDetailsClub(e.target.value)} placeholder="Club / Organisation"
                            className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm" />
                          <AccreditationLevelSelect value={editingDetailsLevelOption} onChange={handleEditDetailsLevelOptionChange} placeholder="Select current accreditation level..." />
                          {editingDetailsLevelOption === "__other__" && (
                            <input value={editingDetailsLevel} onChange={e => setEditingDetailsLevel(e.target.value)} placeholder="Custom accreditation level"
                              className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm" />
                          )}
                          <select value={editingPresentLevel} onChange={e => setEditingPresentLevel(e.target.value)}
                            className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm bg-white">
                            <option value="">Highest course level they can present (not set)</option>
                            {CET_PRESENT_LEVELS.map(l => <option key={l.key} value={l.key}>Can present up to {l.label}</option>)}
                          </select>
                          <div className="border-t border-slate-100 pt-2 space-y-2">
                            <p className="text-xs font-medium text-slate-500">Compliance</p>
                            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                              <label className="text-[11px] text-slate-500">WWCC number
                                <input value={editingWwccNumber} onChange={e => setEditingWwccNumber(e.target.value)} placeholder="e.g. 01234567-01" autoComplete="off"
                                  className="mt-0.5 w-full border border-slate-300 rounded-lg px-3 py-2 text-sm text-slate-800" />
                              </label>
                              <label className="text-[11px] text-slate-500">WWCC expiry
                                <input type="date" value={editingWwccExpiry} onChange={e => setEditingWwccExpiry(e.target.value)}
                                  className="mt-0.5 w-full border border-slate-300 rounded-lg px-3 py-2 text-sm text-slate-800" />
                              </label>
                              <label className="text-[11px] text-slate-500">First Aid expiry
                                <input type="date" value={editingFirstAidExpiry} onChange={e => setEditingFirstAidExpiry(e.target.value)}
                                  className="mt-0.5 w-full border border-slate-300 rounded-lg px-3 py-2 text-sm text-slate-800" />
                              </label>
                            </div>
                          </div>
                          <div className="flex gap-2">
                            <button onClick={saveEditDetails} className="text-xs font-semibold text-indigo-600 hover:text-indigo-700">Save</button>
                            <button onClick={() => setEditingDetailsId(null)} className="text-xs text-slate-500 hover:text-slate-700">Cancel</button>
                          </div>
                        </div>
                      )}
                      {editingMfId === c.id && (
                        <div className="mt-3 border-t border-slate-100 pt-3">
                          <p className="text-xs font-medium text-slate-500 mb-1.5">Assign to Member Federation(s)</p>
                          <div className="flex gap-1.5 flex-wrap mb-2">
                            {MEMBER_FEDERATIONS.map(mf => (
                              <button key={mf.key} type="button" onClick={() => toggleEditingMf(mf.key)}
                                className={`text-xs font-medium px-2.5 py-1 rounded-full border transition-colors ${
                                  editingMfSelection.includes(mf.key) ? "bg-indigo-50 text-indigo-700 border-indigo-200" : "bg-white text-slate-500 border-slate-200"
                                }`}>
                                {mf.label}
                              </button>
                            ))}
                          </div>
                          <div className="flex gap-2">
                            <button onClick={saveMfAssignment} className="text-xs font-semibold text-indigo-600 hover:text-indigo-700">Save</button>
                            <button onClick={() => setEditingMfId(null)} className="text-xs text-slate-500 hover:text-slate-700">Cancel</button>
                          </div>
                        </div>
                      )}
                      {canGrantAccess && editingAccessId === c.id && (
                        <div className="mt-3 border-t border-slate-100 pt-3 space-y-2">
                          <p className="text-xs font-semibold text-violet-700">Course access for {c.name}</p>
                          <p className="text-[11px] text-slate-500">A CET sees no course data until you grant it. Tick a federation for every course in it, or pick individual course numbers.</p>
                          {!accessCreds && (
                            <div className="flex items-center gap-2">
                              <input type="password" inputMode="numeric" maxLength={6} value={accessPin}
                                onChange={e => { setAccessPin(e.target.value.replace(/\D/g, "").slice(0, 6)); setAccessError(""); }}
                                onKeyDown={e => { if (e.key === "Enter") unlockAccess(); }}
                                placeholder="Your PIN" className="w-28 border border-slate-300 rounded-lg px-3 py-1.5 text-sm text-center tracking-widest" />
                              <button onClick={unlockAccess} disabled={accessBusy || accessPin.length < 4} className="text-xs font-semibold text-violet-600 hover:text-violet-700 disabled:opacity-40">Unlock</button>
                              <button onClick={() => setEditingAccessId(null)} className="text-xs text-slate-500 hover:text-slate-700">Cancel</button>
                            </div>
                          )}
                          {accessError && <p className="text-xs text-red-600">{accessError}</p>}
                          {accessCreds && grantMfs.length === 0 && <p className="text-xs text-slate-500">You aren't assigned to a Member Federation, so you can't grant access.</p>}
                          {accessCreds && grantMfs.map(mf => {
                            const label = (MEMBER_FEDERATIONS.find(m => m.key === mf) || {}).label || mf;
                            const nums = coursesByMf[mf] || [];
                            const all = accessCoordMfs.includes(mf);
                            return (
                              <div key={mf} className="rounded-lg border border-slate-200 p-2">
                                <label className="flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
                                  <input type="checkbox" checked={all} onChange={() => toggleAccessMf(mf)} />
                                  {label} — all courses
                                </label>
                                {!all && nums.length > 0 && (
                                  <div className="flex gap-1.5 flex-wrap mt-1.5">
                                    {nums.map(cn => (
                                      <button key={cn} type="button" onClick={() => toggleAccessCourse(cn)}
                                        className={`text-xs font-medium px-2.5 py-1 rounded-full border transition-colors ${
                                          accessCourses.some(n => cnEq(n, cn)) ? "bg-violet-50 text-violet-700 border-violet-200" : "bg-white text-slate-500 border-slate-200"
                                        }`}>
                                        {cn}
                                      </button>
                                    ))}
                                  </div>
                                )}
                                {!all && nums.length === 0 && <p className="text-[11px] text-slate-400 mt-1">No courses yet in this federation.</p>}
                              </div>
                            );
                          })}
                          {accessCreds && session && (session.tier === "master" || session.tier === "lead") && (
                            <div className="rounded-lg border border-amber-200 bg-amber-50 p-2 space-y-1">
                              <p className="text-[11px] text-amber-800">Sign-in PIN for {c.name} (6 digits). It is shown once; give it to them privately.</p>
                              {issuedPin && issuedPin.cetId === c.id && <p className="text-lg font-bold tracking-widest text-slate-900">{issuedPin.pin}</p>}
                              <button onClick={() => issueCetPin(c)} disabled={accessBusy} className="text-xs font-semibold text-amber-800 hover:text-amber-900 disabled:opacity-40">{issuedPin && issuedPin.cetId === c.id ? "Issue a different PIN" : "Issue / reset PIN"}</button>
                            </div>
                          )}
                          {accessCreds && (
                            <div className="flex gap-2">
                              <button onClick={saveAccess} disabled={accessBusy} className="text-xs font-semibold text-violet-600 hover:text-violet-700 disabled:opacity-40">Save</button>
                              <button onClick={() => setEditingAccessId(null)} className="text-xs text-slate-500 hover:text-slate-700">Cancel</button>
                            </div>
                          )}
                        </div>
                      )}
                      {confirmDeleteId === c.id && (
                        <div className="mt-3 flex items-center gap-2 bg-red-50 border border-red-200 rounded-lg p-2.5">
                          <p className="text-xs text-red-700 flex-1">Delete {c.name}? Their past observations will remain in History but they won't appear in the CET dropdown for new observations.</p>
                          <button onClick={() => deleteCet(c.id)} className="text-xs font-semibold text-red-700 hover:text-red-800 whitespace-nowrap">Delete</button>
                          <button onClick={() => setConfirmDeleteId(null)} className="text-xs text-slate-500 hover:text-slate-700 whitespace-nowrap">Cancel</button>
                        </div>
                      )}
                    </div>
                  );
                })}
                </div>
              </div>
            );
          })()}
        </>
      )}
    </div>
  );
}

function CoursesTab({ courses, saveCourses, adminSettings, adminLockouts, recordAdminAttempt }) {
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [titleOption, setTitleOption] = useState("");
  const [title, setTitle] = useState("");
  const [providerOption, setProviderOption] = useState("");
  const [provider, setProvider] = useState("");
  const [levelOption, setLevelOption] = useState("");
  const [level, setLevel] = useState("");
  const [description, setDescription] = useState("");
  const [selAreas, setSelAreas] = useState([]);
  const [showDuplicates, setShowDuplicates] = useState(false);
  const [dupAuthName, setDupAuthName] = useState("");
  const [dupAuthPin, setDupAuthPin] = useState("");
  const [dupAuthed, setDupAuthed] = useState(false);
  const [dupAuthError, setDupAuthError] = useState(false);
  const [dupResultMsg, setDupResultMsg] = useState("");

  const duplicateCourseGroups = (() => {
    const byTitle = {};
    courses.forEach(c => {
      const key = (c.title || "").trim().toLowerCase();
      if (!key) return;
      if (!byTitle[key]) byTitle[key] = [];
      byTitle[key].push(c);
    });
    return Object.values(byTitle).filter(g => g.length > 1).sort((a, b) => a[0].title.localeCompare(b[0].title));
  })();

  function courseCompletenessScore(c) {
    let score = 0;
    if ((c.provider || "").trim()) score++;
    if ((c.level || "").trim()) score++;
    if ((c.description || "").trim()) score++;
    if ((c.areas || []).length) score += c.areas.length;
    return score;
  }

  async function handleDupAuth() {
    if (isLockedOut(adminLockouts, dupAuthName)) {
      setDupAuthError(true);
      return;
    }
    const { match } = await verifyAdmin(dupAuthName, dupAuthPin, "Find duplicates");
    if (!match) {
      setDupAuthError(true);
      return;
    }
    if (!isMasterAdmin(match)) {
      setDupAuthError(false);
      setDupResultMsg("Only a Full Admin can remove duplicate courses.");
      return;
    }
    setDupAuthed(true);
    setDupAuthError(false);
  }

  function removeDuplicateGroup(group) {
    const sorted = [...group].sort((a, b) => courseCompletenessScore(b) - courseCompletenessScore(a));
    const keepId = sorted[0].id;
    const removeIds = new Set(sorted.slice(1).map(c => c.id));
    saveCourses(courses.filter(c => !removeIds.has(c.id)));
    setDupResultMsg(`Kept 1 "${sorted[0].title}", removed ${removeIds.size} duplicate${removeIds.size === 1 ? "" : "s"}.`);
  }

  function removeAllDuplicates() {
    let toRemove = new Set();
    duplicateCourseGroups.forEach(group => {
      const sorted = [...group].sort((a, b) => courseCompletenessScore(b) - courseCompletenessScore(a));
      sorted.slice(1).forEach(c => toRemove.add(c.id));
    });
    saveCourses(courses.filter(c => !toRemove.has(c.id)));
    setDupResultMsg(`Removed ${toRemove.size} duplicate course${toRemove.size === 1 ? "" : "s"} across ${duplicateCourseGroups.length} title${duplicateCourseGroups.length === 1 ? "" : "s"}.`);
  }

  const [showExportAuth, setShowExportAuth] = useState(false);
  const [exportAdminName, setExportAdminName] = useState("");
  const [exportPin, setExportPin] = useState("");
  const [exportError, setExportError] = useState(false);
  const [showBulkUpload, setShowBulkUpload] = useState(false);
  const [bulkPreview, setBulkPreview] = useState([]);
  const [bulkError, setBulkError] = useState("");
  const [bulkDupes, setBulkDupes] = useState([]);
  const [skipDupes, setSkipDupes] = useState(true);

  function handleCourseFile(e) {
    const file = e.target.files[0];
    if (!file) return;
    setBulkError(""); setBulkPreview([]); setBulkDupes([]);
    Papa.parse(file, {
      header: true, skipEmptyLines: true,
      complete: (result) => {
        const rows = result.data;
        if (!rows.length) { setBulkError("No rows found in file."); return; }
        const parsed = rows.map(r => {
          const title = r["Title"] || r["title"] || r["Course"] || r["Course Title"] || "";
          const provider = r["Provider"] || r["provider"] || "";
          const level = r["Level"] || r["level"] || "";
          const description = r["Description"] || r["description"] || "";
          const areasRaw = r["Assessment Areas"] || r["areas"] || "";
          const areas = areasRaw ? areasRaw.split(";").map(a => {
            const match = ASSESSMENT_AREAS.find(aa => aa.label.toLowerCase() === a.trim().toLowerCase());
            return match ? match.key : null;
          }).filter(Boolean) : [];
          return { id: uid(), title: title.trim(), provider: provider.trim(), level: level.trim(), description: description.trim(), areas };
        }).filter(r => r.title);
        if (!parsed.length) { setBulkError("No valid rows found. Make sure your file has a 'Title' column."); return; }
        const dupes = parsed.filter(r => courses.some(c => c.title.toLowerCase() === r.title.toLowerCase()));
        setBulkDupes(dupes.map(r => r.title));
        setBulkPreview(parsed);
      },
      error: () => setBulkError("Could not read file. Make sure it's a valid CSV.")
    });
    e.target.value = "";
  }

  function handleCourseImport() {
    let toImport = bulkPreview;
    if (skipDupes) toImport = bulkPreview.filter(r => !courses.some(c => c.title.toLowerCase() === r.title.toLowerCase()));
    saveCourses([...courses, ...toImport]);
    setBulkPreview([]); setBulkDupes([]); setBulkError(""); setShowBulkUpload(false);
  }

  function handleOpenExportAuth() {
    setShowExportAuth(true);
    setExportAdminName("");
    setExportPin("");
    setExportError(false);
  }

  async function handleConfirmExport() {
    if (isLockedOut(adminLockouts, exportAdminName)) {
      setExportError(true);
      return;
    }
    const { match } = await verifyAdmin(exportAdminName, exportPin, "Export data");
    if (!match) {
      setExportError(true);
      return;
    }
    downloadGenericCsv(coursesToCsvRows(courses), "course-library.csv");
    setShowExportAuth(false);
    setExportAdminName("");
    setExportPin("");
    setExportError(false);
  }

  function handleCancelExportAuth() {
    setShowExportAuth(false);
    setExportAdminName("");
    setExportPin("");
    setExportError(false);
  }

  function toggleArea(k) {
    setSelAreas(s => s.includes(k) ? s.filter(x => x !== k) : [...s, k]);
  }

  function handleTitleOptionChange(value) {
    setTitleOption(value);
    setTitle(value === "__other__" ? "" : value);
  }

  function handleProviderOptionChange(value) {
    setProviderOption(value);
    setProvider(value === "__other__" ? "" : value);
  }

  function handleLevelOptionChange(value) {
    setLevelOption(value);
    setLevel(value === "__other__" ? "" : value);
  }

  function resetForm() {
    setTitle(""); setTitleOption(""); setProvider(""); setProviderOption(""); setLevel(""); setLevelOption("");
    setDescription(""); setSelAreas([]);
    setShowForm(false); setEditingId(null);
  }

  function openAddForm() {
    if (showForm || editingId) { resetForm(); return; }
    setShowForm(true);
  }

  function startEdit(course) {
    setEditingId(course.id);
    setTitle(course.title);
    setTitleOption(COURSE_TITLE_OPTIONS.includes(course.title) ? course.title : "__other__");
    setProvider(course.provider || "");
    setProviderOption(course.provider ? (PROVIDER_OPTIONS.includes(course.provider) ? course.provider : "__other__") : "");
    setLevel(course.level || "");
    setLevelOption(course.level ? (LEVEL_OPTIONS.includes(course.level) ? course.level : "__other__") : "");
    setDescription(course.description || "");
    setSelAreas(course.areas || []);
    setShowForm(true);
  }

  function saveCourse() {
    if (!title.trim() || selAreas.length === 0) return;
    if (editingId) {
      saveCourses(courses.map(c => c.id === editingId
        ? { ...c, title: title.trim(), provider: provider.trim(), level: level.trim(), description: description.trim(), areas: selAreas }
        : c));
    } else {
      const newCourse = { id: uid(), title: title.trim(), provider: provider.trim(), level: level.trim(), description: description.trim(), areas: selAreas };
      saveCourses([...courses, newCourse]);
    }
    resetForm();
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-xl font-bold text-slate-900">Course & Workshop Library</h2>
          <p className="text-sm text-slate-500">Tag each course to the assessment area(s) it develops.</p>
        </div>
        <div className="flex gap-2">
          <button onClick={() => downloadGenericCsv(coursesToCsvRows(courses), "course-library-backup.csv")} disabled={courses.length === 0}
            className="flex items-center gap-1.5 text-sm font-semibold text-emerald-700 border border-emerald-300 px-3 py-2 rounded-lg hover:bg-emerald-50 disabled:opacity-40 disabled:hover:bg-white">
            <FileText className="w-4 h-4" /> Backup CSV
          </button>
          <button onClick={() => { setShowBulkUpload(s => !s); setBulkPreview([]); setBulkError(""); }}
            className="flex items-center gap-1.5 text-sm font-semibold text-slate-700 border border-slate-300 px-3 py-2 rounded-lg hover:bg-slate-100 whitespace-nowrap">
            <Upload className="w-4 h-4" /> Bulk Upload
          </button>
          <button onClick={handleOpenExportAuth} className="flex items-center gap-1.5 text-sm font-semibold text-slate-700 border border-slate-300 px-3 py-2 rounded-lg hover:bg-slate-100 whitespace-nowrap">
            <FileText className="w-4 h-4" /> Export CSV (Admin)
          </button>
          <button onClick={openAddForm} className="flex items-center gap-1.5 text-sm font-semibold text-slate-700 border border-slate-300 px-3 py-2 rounded-lg hover:bg-slate-100 whitespace-nowrap">
            <Plus className="w-4 h-4" /> Add Course
          </button>
          {duplicateCourseGroups.length > 0 && (
            <button onClick={() => setShowDuplicates(s => !s)} className="flex items-center gap-1.5 text-sm font-semibold text-amber-700 border border-amber-300 px-3 py-2 rounded-lg hover:bg-amber-50 whitespace-nowrap">
              <AlertCircle className="w-4 h-4" /> {duplicateCourseGroups.length} Duplicate{duplicateCourseGroups.length === 1 ? "" : "s"} Found
            </button>
          )}
        </div>
      </div>

      {showDuplicates && duplicateCourseGroups.length > 0 && (
        <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 space-y-3">
          <p className="text-sm font-semibold text-amber-900">Duplicate Courses</p>
          <p className="text-xs text-amber-700">Same title found on more than one library entry — usually from bulk-uploading the same file twice. Keeping one removes the rest (whichever has the most details filled in survives). Removed entries stay recoverable from the Bin for 30 days.</p>
          {!dupAuthed ? (
            <div className="space-y-2 pt-1">
              <p className="text-xs text-amber-700">Enter an admin name and PIN to clean these up.</p>
              <div className="grid sm:grid-cols-2 gap-2">
                <input value={dupAuthName} onChange={e => { setDupAuthName(e.target.value); setDupAuthError(false); }} placeholder="Admin name"
                  className={`border rounded-lg px-3 py-2 text-sm ${dupAuthError ? "border-red-400" : "border-amber-300"}`} />
                <input type="password" inputMode="numeric" maxLength={6} value={dupAuthPin}
                  onChange={e => { setDupAuthPin(e.target.value.replace(/\D/g, "").slice(0, 6)); setDupAuthError(false); }}
                  onKeyDown={e => { if (e.key === "Enter") handleDupAuth(); }} placeholder="Admin PIN"
                  className={`border rounded-lg px-3 py-2 text-sm text-center tracking-widest ${dupAuthError ? "border-red-400" : "border-amber-300"}`} />
              </div>
              <button onClick={handleDupAuth} className="bg-amber-600 text-white px-4 py-2 rounded-lg text-sm font-semibold hover:bg-amber-700">Unlock</button>
              {dupAuthError && (
                <p className="text-xs text-red-600">
                  {isLockedOut(adminLockouts, dupAuthName)
                    ? `Too many incorrect attempts — locked for ${lockoutRemainingMinutes(adminLockouts, dupAuthName)} more minute${lockoutRemainingMinutes(adminLockouts, dupAuthName) === 1 ? "" : "s"}.`
                    : "Incorrect admin name or PIN."}
                </p>
              )}
              {dupResultMsg && <p className="text-xs text-red-600">{dupResultMsg}</p>}
            </div>
          ) : (
            <div className="space-y-2">
              {dupResultMsg && <p className="text-xs font-medium text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">{dupResultMsg}</p>}
              <button onClick={removeAllDuplicates} className="bg-amber-600 text-white text-sm font-semibold px-4 py-2 rounded-lg hover:bg-amber-700">
                Remove All Duplicates (keep one of each)
              </button>
              <div className="space-y-1.5 pt-1">
                {duplicateCourseGroups.map(group => (
                  <div key={group[0].title} className="flex items-center justify-between gap-2 bg-white rounded-lg border border-amber-200 px-3 py-2">
                    <p className="text-sm text-slate-700">{group[0].title} <span className="text-xs text-slate-500">({group.length} copies)</span></p>
                    <button onClick={() => removeDuplicateGroup(group)} className="text-xs font-semibold text-amber-700 hover:text-amber-800 whitespace-nowrap">Keep 1</button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {showBulkUpload && (
        <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-3">
          <p className="text-sm font-semibold text-slate-800">Bulk Upload Courses via CSV</p>
          <p className="text-xs text-slate-500">Upload your backup CSV. Expected columns: <strong>Title, Provider, Level, Description, Assessment Areas</strong>. Only Title is required.</p>
          <input type="file" accept=".csv" onChange={handleCourseFile}
            className="block w-full text-sm text-slate-600 file:mr-3 file:py-2 file:px-4 file:rounded-lg file:border file:border-slate-300 file:text-sm file:font-semibold file:bg-white hover:file:bg-slate-50" />
          {bulkError && <p className="text-xs text-red-600">{bulkError}</p>}
          {bulkPreview.length > 0 && (
            <div className="space-y-2">
              <p className="text-xs text-slate-600"><strong>{bulkPreview.length}</strong> course{bulkPreview.length !== 1 ? "s" : ""} found in file.{bulkDupes.length > 0 ? ` ${bulkDupes.length} duplicate${bulkDupes.length !== 1 ? "s" : ""} detected.` : ""}</p>
              {bulkDupes.length > 0 && (
                <label className="flex items-center gap-2 text-xs text-slate-600 cursor-pointer">
                  <input type="checkbox" checked={skipDupes} onChange={e => setSkipDupes(e.target.checked)} />
                  Skip duplicates (recommended)
                </label>
              )}
              <div className="max-h-36 overflow-y-auto border border-slate-200 rounded-lg bg-white divide-y divide-slate-100">
                {bulkPreview.map((r, i) => (
                  <div key={i} className={`px-3 py-2 flex items-center gap-2 ${bulkDupes.includes(r.title) ? "bg-amber-50" : ""}`}>
                    <span className="text-xs text-slate-700 flex-1 truncate">{r.title}</span>
                    {r.provider && <span className="text-xs text-slate-500 truncate">{r.provider}</span>}
                    {bulkDupes.includes(r.title) && <span className="text-xs text-amber-600 font-medium shrink-0">duplicate</span>}
                  </div>
                ))}
              </div>
              <button onClick={handleCourseImport}
                className="flex items-center gap-1.5 bg-slate-900 text-white text-sm font-semibold px-4 py-2 rounded-lg hover:bg-slate-700">
                Import {skipDupes ? bulkPreview.filter(r => !courses.some(c => c.title.toLowerCase() === r.title.toLowerCase())).length : bulkPreview.length} Course{bulkPreview.length !== 1 ? "s" : ""}
              </button>
            </div>
          )}
        </div>
      )}

      {showExportAuth && (
        <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-3">
          <p className="text-sm text-slate-600">Enter an admin name and PIN to export the Course Library as a CSV file.</p>
          <div className="grid sm:grid-cols-2 gap-2">
            <input value={exportAdminName} onChange={e => { setExportAdminName(e.target.value); setExportError(false); }} placeholder="Admin name"
              className={`border rounded-lg px-3 py-2 text-sm ${exportError ? "border-red-400" : "border-slate-300"}`} />
            <input type="password" inputMode="numeric" maxLength={6} value={exportPin}
              onChange={e => { setExportPin(e.target.value.replace(/\D/g, "").slice(0, 6)); setExportError(false); }} placeholder="Admin PIN"
                onKeyDown={e => { if (e.key === "Enter") handleConfirmExport(); }}
              className={`border rounded-lg px-3 py-2 text-sm text-center tracking-widest ${exportError ? "border-red-400" : "border-slate-300"}`} />
          </div>
          <div className="flex items-center gap-2">
            <button onClick={handleConfirmExport} className="text-sm font-semibold text-indigo-600 hover:text-indigo-700 whitespace-nowrap">Export CSV</button>
            <button onClick={handleCancelExportAuth} className="text-sm text-slate-500 hover:text-slate-700 whitespace-nowrap">Cancel</button>
          </div>
          {exportError && (
            <p className="text-xs text-red-600">
              {isLockedOut(adminLockouts, exportAdminName)
                ? `Too many incorrect attempts — locked for ${lockoutRemainingMinutes(adminLockouts, exportAdminName)} more minute${lockoutRemainingMinutes(adminLockouts, exportAdminName) === 1 ? "" : "s"}.`
                : "Incorrect admin name or PIN."}
            </p>
          )}
        </div>
      )}

      {(showForm || editingId) && (
        <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
          <p className="text-sm font-semibold text-slate-800">{editingId ? "Edit Course" : "New Course"}</p>
          <div className="grid grid-cols-3 gap-3">
            <select value={titleOption} onChange={e => handleTitleOptionChange(e.target.value)} className="border border-slate-300 rounded-lg px-3 py-2 text-sm bg-white">
              <option value="">Select course title...</option>
              {COURSE_TITLE_OPTIONS.map(opt => <option key={opt} value={opt}>{opt}</option>)}
              <option value="__other__">Other (type your own)</option>
            </select>
            <select value={providerOption} onChange={e => handleProviderOptionChange(e.target.value)} className="border border-slate-300 rounded-lg px-3 py-2 text-sm bg-white">
              <option value="">Select provider...</option>
              {PROVIDER_OPTIONS.map(opt => <option key={opt} value={opt}>{opt}</option>)}
              <option value="__other__">Other (type your own)</option>
            </select>
            <select value={levelOption} onChange={e => handleLevelOptionChange(e.target.value)} className="border border-slate-300 rounded-lg px-3 py-2 text-sm bg-white">
              <option value="">Select level...</option>
              {LEVEL_OPTIONS.map(opt => <option key={opt} value={opt}>{opt}</option>)}
              <option value="__other__">Other (type your own)</option>
            </select>
          </div>
          {(titleOption === "__other__" || providerOption === "__other__" || levelOption === "__other__") && (
            <div className="grid grid-cols-3 gap-3">
              {titleOption === "__other__"
                ? <input value={title} onChange={e => setTitle(e.target.value)} placeholder="Custom course / workshop title" className="border border-slate-300 rounded-lg px-3 py-2 text-sm" />
                : <div />}
              {providerOption === "__other__"
                ? <input value={provider} onChange={e => setProvider(e.target.value)} placeholder="Custom provider" className="border border-slate-300 rounded-lg px-3 py-2 text-sm" />
                : <div />}
              {levelOption === "__other__"
                ? <input value={level} onChange={e => setLevel(e.target.value)} placeholder="Custom level" className="border border-slate-300 rounded-lg px-3 py-2 text-sm" />
                : <div />}
            </div>
          )}
          <div>
            <label className="text-xs font-medium text-slate-500 mb-1.5 block">Description / key content (optional)</label>
            <textarea value={description} onChange={e => setDescription(e.target.value)} rows={3}
              placeholder="Key tools, models or content covered on this course..." className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm" />
          </div>
          <div>
            <p className="text-xs font-medium text-slate-500 mb-1.5">Develops which assessment area(s)?</p>
            <div className="flex gap-2 flex-wrap">
              {ASSESSMENT_AREAS.map(a => (
                <button key={a.key} onClick={() => toggleArea(a.key)}
                  className={`text-xs font-medium px-3 py-1.5 rounded-full border transition-colors ${
                    selAreas.includes(a.key) ? "bg-indigo-50 text-indigo-700 border-indigo-200" : "bg-white text-slate-500 border-slate-200"
                  }`}>
                  {a.label}
                </button>
              ))}
            </div>
          </div>
          <div className="flex gap-2">
            <button onClick={saveCourse} className="bg-slate-900 text-white px-4 py-2 rounded-lg text-sm font-semibold">{editingId ? "Save Changes" : "Save Course"}</button>
            <button onClick={resetForm} className="px-4 py-2 rounded-lg text-sm font-medium text-slate-500">Cancel</button>
          </div>
        </div>
      )}

      {courses.length === 0 ? (
        <div className="bg-white rounded-xl border border-slate-200 p-8 text-center text-slate-500 text-sm">No courses in the library yet. Add the courses/workshops you can recommend.</div>
      ) : (
        <div className="space-y-6">
          {COURSE_LEVEL_GROUP_ORDER.map(group => {
            const groupCourses = courses.filter(c => courseLevelGroup(c.title) === group).sort((a, b) => a.title.localeCompare(b.title));
            if (groupCourses.length === 0) return null;
            return (
              <div key={group}>
                <h3 className="text-xs font-bold uppercase tracking-wide text-slate-500 mb-2">{group}</h3>
                <div className="grid sm:grid-cols-2 gap-3">
                  {groupCourses.map(c => (
                    <div key={c.id} className="bg-white rounded-xl border border-slate-200 p-4">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <p className="font-semibold text-slate-900 text-sm">{c.title}</p>
                          <p className="text-xs text-slate-500 mb-2">{[c.provider, c.level].filter(Boolean).join(" · ")}</p>
                        </div>
                        <button onClick={() => startEdit(c)} className="text-slate-500 hover:text-slate-700 p-1 rounded-md hover:bg-slate-100 shrink-0">
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                      </div>
                      <div className="flex gap-1.5 flex-wrap">
                        {(c.areas || []).map(k => {
                          const a = ASSESSMENT_AREAS.find(aa => aa.key === k);
                          return a ? <span key={k} className="text-xs font-medium px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700">{a.label}</span> : null;
                        })}
                      </div>
                      {c.description && <p className="text-xs text-slate-500 mt-2 whitespace-pre-wrap">{c.description}</p>}
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

function emptyCompletedTaskForm() {
  return {
    coachId: "",
    courseOption: "",
    courseTitle: "",
    courseNumber: "",
    memberFederation: DEFAULT_MEMBER_FEDERATION,
    attendancePercent: "",
    onlineModulesPercent: "",
    formativeAssessmentDone: false,
    videoLink: "",
    checkpoint: "",
    team: "",
    sessionPlansDone: {},
    sessionPlansOutcomes: {},
    goalscoringPresentationDone: false,
    gamePlanDone: false,
    analysisSessionPlanDone: false,
    annualPlanDone: false,
    coachingSession25MinDone: false,
    assessmentObservationDone: false,
    sixWeekCycleDone: false,
    fcDetailsDone: false,
    practicalSessionDone: false,
    practicalSessionOutcome: "",
    practicalReassessmentDone: false,
    sessionPlansReassessmentDone: {},
    courseworkNotes: {},
    recommendNextLevel: false,
    recommendNextLevelNotes: "",
  };
}

function courseworkProgress(record, coachTopics) {
  if (record.sheetDriven) {
    const its = courseworkItems(record, coachTopics).filter(i => !i.isReassessment);
    return { done: its.filter(i => i.done).length, total: its.length };
  }
  const noModules = isADiploma(record.courseTitle);
  const onlineDone = !noModules && (record.onlineModulesPercent || 0) >= 100 ? 1 : 0;
  const formativeDone = !noModules && record.formativeAssessmentDone ? 1 : 0;
  if (isCDiploma(record.courseTitle)) {
    // Once a Not Yet Competent practical is reassessed (ticked), it counts
    // as done here too — otherwise done/total could never reach 100%.
    const practicalDone = record.practicalSessionOutcome === "Not Yet Competent"
      ? !!record.practicalReassessmentDone
      : !!record.practicalSessionDone;
    return { done: (practicalDone ? 1 : 0) + onlineDone + formativeDone, total: 3 };
  }
  if (isBDiploma(record.courseTitle) || isADiploma(record.courseTitle)) {
    const isB = isBDiploma(record.courseTitle);
    const isA = !isB;
    const topics = (coachTopics || []).slice(0, 4);
    // Same logic per session topic: a Not Yet Competent topic only counts
    // once its Reassessment tickbox is done, not its (permanently false)
    // original done flag.
    const sessionDone = topics.filter(t => {
      const outcome = (record.sessionPlansOutcomes && record.sessionPlansOutcomes[t]) || "";
      if (outcome === "Not Yet Competent") return !!(record.sessionPlansReassessmentDone && record.sessionPlansReassessmentDone[t]);
      return !!(record.sessionPlansDone && record.sessionPlansDone[t]);
    }).length;
    const fixedDone = [
      record.goalscoringPresentationDone,
      record.gamePlanDone,
      record.analysisSessionPlanDone,
      record.annualPlanDone,
      record.sixWeekCycleDone,
      record.fcDetailsDone,
      ...(isB ? [record.coachingSession25MinDone] : []),
    ].filter(Boolean).length;
    const obsBlocks = assessmentObsBlocksFor(record);
    const obsDone = obsBlocks.length ? obsBlocks.filter(b => assessmentObsBlockDone(record, b)).length : (hasAssessmentObs(record) && assessmentObsDone(record) ? 1 : 0);
    const obsTotal = obsBlocks.length || (hasAssessmentObs(record) ? 1 : 0);
    return { done: sessionDone + fixedDone + onlineDone + formativeDone + obsDone, total: topics.length + (isB ? 7 : 6) + (isA ? 0 : 2) + obsTotal };
  }
  return { done: 0, total: 0 };
}

// Whether a coach-sheet cell counts as "done" for a custom checklist column.
function isTickedCell(raw) {
  const v = (raw == null ? "" : raw).toString().trim().toLowerCase();
  if (!v) return false;
  return /^(y|yes|true|x|\u2713|\u2714|1|done|complete|completed|submitted|received|100%?)$/.test(v);
}

// Merge freshly imported custom items into an existing sheet-driven record
// without ever clearing something already ticked.
function mergeCustomItems(existing, incoming) {
  const out = (existing || []).map(e => {
    const inc = (incoming || []).find(i => i.label === e.label);
    return inc ? { ...e, done: !!(e.done || inc.done) } : e;
  });
  (incoming || []).forEach(i => { if (!out.some(e => e.label === i.label)) out.push({ label: i.label, done: !!i.done }); });
  return out;
}

function isAttendedCell(raw, diplomaType) {
  const v = (raw || "").toString().trim();
  if (!v) return false;
  if (/^n$/i.test(v)) return false;
  if (/^y$/i.test(v)) return true;
  const numberPattern = diplomaType === "C" ? /^1\d{2}$/ : /^2\d{2}$/;
  return numberPattern.test(v);
}

function isDateColumnHeader(header, diplomaType) {
  const maxNum = diplomaType === "C" ? 4 : diplomaType === "A" ? 12 : 9;
  const bracketMatch = (header || "").match(/\((\d{1,2})\)/);
  if (!bracketMatch) return false;
  const num = parseInt(bracketMatch[1], 10);
  if (isNaN(num) || num < 1 || num > maxNum) return false;
  return /\d{1,2}[\/\-.]\d{1,2}([\/\-.]\d{2,4})?/.test(header);
}

function guessClubHeader(headers) {
  const patterns = [/^club$/i, /^team$/i, /^club\s*\/\s*team$/i, /^team\s*\/\s*club$/i, /^team\s*name$/i, /^club\s*name$/i, /^suborganisation$/i, /^sub-organisation$/i, /suborg/i];
  for (const p of patterns) {
    const found = headers.find(h => p.test(h.trim()));
    if (found) return found;
  }
  return "";
}

function guessNameHeader(headers) {
  return headers.find(h => h.trim().toLowerCase() === "name")
    || headers.find(h => /^(cet|tutor|educator|coach)['\u2019]?s?\s*name$/i.test(h.trim()))
    || headers.find(h => /full\s*name/i.test(h))
    || headers.find(h => /name/i.test(h) && !/club|team|organisation|organization/i.test(h))
    || headers.find(h => /\b(cet|tutor|educator)\b/i.test(h))
    || headers[0];
}

function guessTopicHeader(headers, n) {
  const patterns = [new RegExp(`session\\s*topic\\s*${n}\\b`, "i"), new RegExp(`topic\\s*${n}\\b`, "i")];
  for (const p of patterns) {
    const found = headers.find(h => p.test(h));
    if (found) return found;
  }
  return "";
}

function guessCetHeader(headers) {
  return headers.find(h => h.trim().toLowerCase() === "cet")
    || headers.find(h => /^cet\s*name$/i.test(h.trim()))
    || headers.find(h => /\bcet\b/i.test(h))
    || headers.find(h => /coach\s*educat(or|ion)\s*tutor/i.test(h))
    || headers.find(h => /tutor/i.test(h))
    || "";
}

function guessSessionActivityHeader(headers) {
  return headers.find(h => h.trim().toLowerCase() === "session activity")
    || headers.find(h => /session\s*activity/i.test(h))
    || headers.find(h => h.trim().toLowerCase() === "session topic")
    || headers.find(h => /session\s*topic|coaching\s*activity/i.test(h))
    || "";
}

function guessOnlineModulesHeader(headers) {
  return headers.find(h => h.trim().toLowerCase() === "online modules")
    || headers.find(h => /online\s*modules?/i.test(h))
    || headers.find(h => /e-?learning/i.test(h))
    || "";
}

function parseOnlineModulesCell(raw) {
  const v = (raw || "").toString().trim();
  if (!v) return null;
  if (/^y$/i.test(v)) return 100;
  if (/^n$/i.test(v)) return 0;
  const fraction = v.match(/^(\d+)\s*\/\s*(\d+)$/);
  if (fraction) {
    const num = parseInt(fraction[1], 10), den = parseInt(fraction[2], 10);
    if (den > 0) return Math.max(0, Math.min(100, Math.round((num / den) * 100)));
  }
  const pctMatch = v.match(/^(\d{1,3})\s*%?$/);
  if (pctMatch) return Math.max(0, Math.min(100, parseInt(pctMatch[1], 10)));
  return null;
}

// Shared PDF generator — renders an HTML document string into a hidden
// off-screen iframe (so external images actually load and the page's own
// styles don't interfere), then captures it to a real downloadable PDF
// file via html2pdf.js. Used by both the single-observation Save PDF and
// the combined candidate report below.
// Preferred exporter: send the report HTML to /api/pdf, where Chromium prints
// it to a real vector PDF (sharp, selectable text). Returns true on success;
// false means "use the canvas fallback" (e.g. route unavailable or timed out).
async function saveHtmlAsPdfOnServer(htmlContent, filename) {
  const doc = new DOMParser().parseFromString(htmlContent, "text/html");
  doc.querySelectorAll("script").forEach((n) => n.remove());
  // External logos must come through the same-origin proxy.
  doc.querySelectorAll("img").forEach((img) => {
    const src = img.getAttribute("src") || "";
    if (/^https?:\/\//i.test(src) && !src.startsWith(window.location.origin)) {
      img.setAttribute("src", "/api/logo-proxy?url=" + encodeURIComponent(src));
    }
  });
  // Repeat the report header on every page: move it into a table <thead>,
  // which print engines repeat per page, with the rest of the body beneath.
  const header = doc.querySelector(".header");
  if (header) {
    const table = doc.createElement("table");
    table.className = "pdf-wrap";
    const thead = doc.createElement("thead");
    const htr = doc.createElement("tr"); const htd = doc.createElement("td");
    htd.appendChild(header); htr.appendChild(htd); thead.appendChild(htr);
    const tbody = doc.createElement("tbody");
    const btr = doc.createElement("tr"); const btd = doc.createElement("td");
    while (doc.body.firstChild) btd.appendChild(doc.body.firstChild);
    btr.appendChild(btd); tbody.appendChild(btr);
    table.appendChild(thead); table.appendChild(tbody);
    doc.body.appendChild(table);
  }
  const printStyle = doc.createElement("style");
  printStyle.textContent = `
    @page { size: A4; margin: 12mm 12mm 14mm 12mm; }
    html, body { background: #fff !important; }
    body { zoom: 0.86; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    /* Pills carry lopsided padding as a workaround for the canvas exporter;
       real browser printing centres text, so make it symmetric here. */
    .badge { padding: 5px 9px !important; }
    .chip-slate { padding: 5px 10px !important; }
    .type-badge { padding: 7px 12px !important; }
    .outcome-badge { padding: 7px 14px !important; }
    .pathway-chip { padding: 6px 12px !important; }
    table.pdf-wrap { width: 100%; border-collapse: collapse; }
    table.pdf-wrap > thead { display: table-header-group; }
    table.pdf-wrap > thead > tr > td, table.pdf-wrap > tbody > tr > td { padding: 0; border: 0; }
    [data-pdf-nosplit] { break-inside: avoid; page-break-inside: avoid; }
    .page { padding: 0 !important; max-width: none !important; }
  `;
  doc.head.appendChild(printStyle);

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 50000);
  try {
    const res = await fetch("/api/pdf", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ html: "<!doctype html>" + doc.documentElement.outerHTML }),
      signal: ctrl.signal,
    });
    if (!res.ok || !(res.headers.get("content-type") || "").includes("application/pdf")) return false;
    const blob = await res.blob();
    if (blob.size < 1000) return false;
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    return true;
  } finally {
    clearTimeout(timer);
  }
}

async function saveHtmlAsPdf(htmlContent, filename) {
  try {
    if (await saveHtmlAsPdfOnServer(htmlContent, filename)) return;
  } catch (e) { /* fall through to the in-browser exporter */ }
  const [{ default: html2canvas }, { jsPDF }] = await Promise.all([
    import("html2canvas"),
    import("jspdf"),
  ]);
  // Some HTML templates (built for "open in a new tab and print directly")
  // embed a window.print() script. That script would otherwise also fire
  // when this same markup loads for rendering — stripping it here keeps
  // PDF generation self-contained.
  const safeHtmlContent = htmlContent.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "");

  // Rendering used to go through html2pdf.js's own wrapper around
  // html2canvas, fed via an offscreen <iframe>. That combination has two
  // confirmed, separately-reproduced bugs: (1) html2pdf.js/html2canvas
  // silently drops every CSS class rule from a <style> tag when the source
  // element lives in an iframe — inline styles survive, class-based ones
  // don't, producing a technically-complete but totally unstyled PDF; and
  // (2) rendering straight into the main document (no iframe) fixes the
  // styling, but html2pdf.js's own internal element-cloning step then
  // computes a zero-height canvas for that content, producing a blank
  // PDF — worse than the original bug. Calling html2canvas directly (no
  // html2pdf.js wrapper) on a container in the main document avoids both:
  // styling applies correctly and height computes correctly.
  //
  // Everything (header included) is captured in ONE html2canvas pass —
  // deliberately not a separate render for the header. An earlier version
  // cloned the header into its own offscreen container and rendered it
  // with a second html2canvas call, which meant the hotlinked Member
  // Federation logo images got fetched a second time; that second fetch
  // raced/failed and produced a blank logo. Capturing everything together
  // in a single pass — the same approach that already renders these
  // images correctly everywhere else in the app — avoids that entirely.
  // The header is then cropped out of that one canvas and reused as a
  // repeating header on every page, the way a running header works in a
  // real document, rather than only appearing once at the top of page 1.
  //
  // Page-splitting is done by hand below too, with two refinements on top
  // of a plain fixed-height slice: (1) real page margins, since a raw
  // pixel slice reaching edge-to-edge made every export look like a
  // screenshot rather than a document; (2) "don't split me" awareness for
  // any element marked data-pdf-nosplit — a blind pixel-count cut has no
  // idea a candidate card or an assessment-area card is mid-way through,
  // so before each cut this checks whether it would land inside one of
  // those elements and, if so, pulls the cut back to just above it —
  // pushing that element whole onto the next page instead of slicing
  // through it.
  const styleMatch = safeHtmlContent.match(/<style[^>]*>([\s\S]*?)<\/style>/i);
  const bodyMatch = safeHtmlContent.match(/<body[^>]*>([\s\S]*?)<\/body>/i);

  const styleEl = document.createElement("style");
  styleEl.textContent = styleMatch ? styleMatch[1] : "";
  document.head.appendChild(styleEl);

  const container = document.createElement("div");
  container.style.position = "absolute";
  container.style.left = "-99999px";
  container.style.top = "0";
  container.style.width = "800px";
  container.innerHTML = bodyMatch ? bodyMatch[1] : safeHtmlContent;
  document.body.appendChild(container);

  try {
    await new Promise((resolve) => {
      const imgs = container.querySelectorAll("img");
      if (!imgs || imgs.length === 0) { resolve(); return; }
      let loaded = 0;
      const done = () => { loaded++; if (loaded >= imgs.length) resolve(); };
      Array.from(imgs).forEach((img) => { img.complete ? done() : (img.onload = img.onerror = done); });
      setTimeout(resolve, 3000);
    });

    // Measure the header's extent (if any) before rendering, so it can be
    // cropped out of the single resulting canvas afterwards. Left in
    // place for the render itself — removing it would just leave a gap.
    const headerEl = container.querySelector(".header");
    const containerTopForHeader = container.getBoundingClientRect().top;
    const headerRectPx = headerEl
      ? { top: headerEl.getBoundingClientRect().top - containerTopForHeader, bottom: headerEl.getBoundingClientRect().bottom - containerTopForHeader }
      : null;

    // html2canvas positions text inside small rounded "pills" a few pixels
    // low on some platforms (it estimates the baseline itself), so the
    // wording never looked centred in badges. Draw each pill ourselves on a
    // canvas — canvas text is centred from the font's cap height, which
    // behaves identically everywhere — and use that picture as the pill's
    // background with the live text hidden. Layout is untouched.
    try {
      if (document.fonts && document.fonts.ready) await document.fonts.ready;
      container.querySelectorAll("*").forEach((el) => {
        if (el.children.length || !el.textContent.trim()) return;
        const cs = getComputedStyle(el);
        if (!/^(inline-block|block|flex|inline-flex)$/.test(cs.display) || parseFloat(cs.borderTopLeftRadius) < 50) return;
        const w = el.offsetWidth, h = el.offsetHeight;
        if (!w || !h || h > 60) return;
        const k = 4;
        const cv = document.createElement("canvas");
        cv.width = Math.round(w * k); cv.height = Math.round(h * k);
        const g = cv.getContext("2d");
        g.scale(k, k);
        const bw = parseFloat(cs.borderTopWidth) || 0;
        const rr = (x, y, ww, hh, r) => { g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + ww, y, x + ww, y + hh, r); g.arcTo(x + ww, y + hh, x, y + hh, r); g.arcTo(x, y + hh, x, y, r); g.arcTo(x, y, x + ww, y, r); g.closePath(); };
        if (cs.backgroundColor && cs.backgroundColor !== "rgba(0, 0, 0, 0)") { g.fillStyle = cs.backgroundColor; rr(0, 0, w, h, h / 2); g.fill(); }
        if (bw > 0 && cs.borderTopStyle !== "none" && cs.borderTopColor !== "rgba(0, 0, 0, 0)") { g.strokeStyle = cs.borderTopColor; g.lineWidth = bw; rr(bw / 2, bw / 2, w - bw, h - bw, (h - bw) / 2); g.stroke(); }
        let txt = el.textContent.trim();
        if (cs.textTransform === "uppercase") txt = txt.toUpperCase();
        g.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
        g.fillStyle = cs.color; g.textAlign = "center"; g.textBaseline = "alphabetic";
        const cap = g.measureText("H").actualBoundingBoxAscent || parseFloat(cs.fontSize) * 0.72;
        g.fillText(txt, w / 2, h / 2 + cap / 2);
        el.style.backgroundImage = `url(${cv.toDataURL("image/png")})`;
        el.style.backgroundSize = "100% 100%";
        el.style.backgroundColor = "transparent";
        el.style.borderColor = "transparent";
        el.style.color = "transparent";
      });
    } catch (e) { /* fall back to plain rendering */ }

    // Sharper text for short reports (3x), stepping back to 2x for very long
    // ones so the canvas stays inside browser size limits.
    const renderScale = Math.max(2, Math.min(3, Math.sqrt(14000000 / (800 * Math.max(container.offsetHeight, 1)))));
    const canvas = await html2canvas(container, { scale: renderScale, useCORS: true });

    const pdf = new jsPDF({ unit: "mm", format: "a4", orientation: "portrait" });
    const pageWidthMm = 210, pageHeightMm = 297;
    const sideMarginMm = 12, topMarginMm = 12, bottomMarginMm = 14, headerGapMm = 4;
    const contentWidthMm = pageWidthMm - sideMarginMm * 2;
    const pxPerMm = canvas.width / contentWidthMm;
    const scaleFactor = canvas.width / container.offsetWidth;

    let headerCanvas = null;
    let contentStartPx = 0;
    if (headerRectPx) {
      const headerBottomPx = Math.round(headerRectPx.bottom * scaleFactor);
      headerCanvas = document.createElement("canvas");
      headerCanvas.width = canvas.width;
      headerCanvas.height = headerBottomPx;
      headerCanvas.getContext("2d").drawImage(canvas, 0, 0, canvas.width, headerBottomPx, 0, 0, canvas.width, headerBottomPx);
      contentStartPx = headerBottomPx;
    }
    const headerHeightMm = headerCanvas ? (headerCanvas.height / pxPerMm) : 0;
    const contentTopMm = topMarginMm + (headerCanvas ? headerHeightMm + headerGapMm : 0);
    const contentAreaHeightMm = pageHeightMm - contentTopMm - bottomMarginMm;
    const contentAreaHeightPx = Math.max(1, contentAreaHeightMm * pxPerMm);

    // Elements marked as not to be split across a page break — measured
    // in container CSS px (via the shared viewport frame, so it stays
    // correct regardless of page scroll), then converted to canvas px.
    const containerTop = container.getBoundingClientRect().top;
    container.querySelectorAll(".plan-field-card, .info-box, .box, .action-plan-box, .signature-row, .pathway-box, .final-score-row, .meta-grid, .area-card, .outcome-box, tr").forEach(el => el.setAttribute("data-pdf-nosplit", "1"));
    const noSplitBlocks = Array.from(container.querySelectorAll("[data-pdf-nosplit]"))
      .map(el => {
        const rect = el.getBoundingClientRect();
        return { top: (rect.top - containerTop) * scaleFactor, bottom: (rect.bottom - containerTop) * scaleFactor };
      })
      // Keep section headings with the content that follows them.
      .concat(Array.from(container.querySelectorAll(".section-title")).map(el => {
        const rect = el.getBoundingClientRect();
        return { top: (rect.top - containerTop) * scaleFactor, bottom: (rect.bottom - containerTop) * scaleFactor + 90 * scaleFactor };
      }))
      .sort((a, b) => a.top - b.top);

    const slices = [];
    let start = contentStartPx;
    while (start < canvas.height - 1) {
      let end = Math.min(start + contentAreaHeightPx, canvas.height);
      const violated = noSplitBlocks.find(b => b.top > start && b.top < end && b.bottom > end && (b.bottom - b.top) <= contentAreaHeightPx);
      if (violated) end = violated.top;
      if (end <= start) end = Math.min(start + contentAreaHeightPx, canvas.height);
      slices.push({ start, end });
      start = end;
    }
    if (slices.length === 0) slices.push({ start: contentStartPx, end: canvas.height });

    slices.forEach((slice, i) => {
      if (i > 0) pdf.addPage();
      if (headerCanvas) {
        pdf.addImage(headerCanvas.toDataURL("image/png"), "PNG", sideMarginMm, topMarginMm, contentWidthMm, headerHeightMm);
      }
      const sliceHeightPx = slice.end - slice.start;
      const sliceCanvas = document.createElement("canvas");
      sliceCanvas.width = canvas.width;
      sliceCanvas.height = sliceHeightPx;
      const ctx = sliceCanvas.getContext("2d");
      ctx.drawImage(canvas, 0, slice.start, canvas.width, sliceHeightPx, 0, 0, canvas.width, sliceHeightPx);
      const imgData = sliceCanvas.toDataURL("image/jpeg", 0.98);
      const sliceHeightMm = sliceHeightPx / pxPerMm;
      pdf.addImage(imgData, "JPEG", sideMarginMm, contentTopMm, contentWidthMm, sliceHeightMm);
    });

    pdf.save(filename);
  } finally {
    document.body.removeChild(container);
    document.head.removeChild(styleEl);
  }
}

// Course Report export — either the full cohort or filtered to just
// candidates with outstanding coursework, matching the same document
// style as the individual candidate PDF.
// Checklist item label as report HTML — "(Reassessment)" is bold + underlined
// so a re-observation stands out from the original attempt.
function itemLabelHtml(i) {
  const esc = (x) => (x || "").toString().replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const text = String(i.display || i.label || "");
  if (text.endsWith(REASSESSMENT_SUFFIX)) return `<span style="font-weight:700;color:#0f172a;">${esc(text.slice(0, -REASSESSMENT_SUFFIX.length))} <span style="display:inline-block;border-bottom:1.5px solid #0f172a;padding-bottom:3px;line-height:1.2;">(Reassessment Needed)</span></span>`;
  // Original attempt that was Not Yet Competent: greyed back.
  if (i.outcome === "Not Yet Competent") return `<span style="color:#64748b;">${esc(text)}</span>`;
  return esc(text);
}

// Guidance note a CET typed under an unticked checklist item, as report HTML.
// Online Modules / Formative Assessment have no note box, so they're skipped.
function itemNoteHtml(task, label) {
  if (label === "Online Modules" || label === "Formative Assessment") return "";
  const note = String((task.courseworkNotes || {})[label] || "").trim();
  if (!note) return "";
  const esc = (x) => x.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return `<div style="margin-top:3px;font-size:12px;color:#334155;line-height:1.4;"><strong style="color:#0f172a;">Note:</strong> ${esc(note)}</div>`;
}

function buildCourseReportHtml(group, coaches, incompleteOnly) {
  const esc = (s) => (s || "").toString().replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const rows = [...group.records].sort((a, b) => (a.coachName || "").localeCompare(b.coachName || "")).map(t => {
    const cardCoach = coaches.find(c => c.id === t.coachId);
    const { done, total } = courseworkProgress(t, cardCoach?.topics);
    const items = total > 0 ? courseworkItems(t, cardCoach?.topics, t.team) : [];
    const outstanding = items.filter(i => !i.done);
    return { t, done, total, outstanding };
  }).filter(r => !incompleteOnly || r.outstanding.length > 0);

  const blockOptionsFor = (t) => diplomaBlocksFor(t.courseTitle, t);

  const candidateSections = rows.map(({ t, done, total, outstanding }) => {
    const outstandingRows = outstanding.length > 0
      ? `<table style="width:100%;border-collapse:collapse;font-size:12px;margin:6px 0 10px;">${outstanding.map(i => `<tr><td style="padding:4px 8px;border:1px solid #ddd;">☐ ${itemLabelHtml(i)}${itemNoteHtml(t, i.label)}</td></tr>`).join("")}</table>`
      : `<p style="font-size:12px;color:#059669;font-weight:600;margin:4px 0 10px;">All coursework completed.</p>`;
    const blockOpts = blockOptionsFor(t);
    const statuses = t.blockStatuses || {};
    const trackingRow = blockOpts.length > 0
      ? `<p style="font-size:12px;margin:0 0 10px;color:#475569;">Progress Tracking: ${blockOpts.map(b => `${esc(b)}: ${esc(normProgress(statuses[b]) || "not set")}${hasEngagement(t) && (t.blockEngagement || {})[b] !== undefined ? ` (engagement ${(t.blockEngagement || {})[b]}/3)` : ""}`).join(" · ")}</p>`
      : "";
    return `
      <div data-pdf-nosplit="1" style="border:1px solid #e2e8f0;border-radius:8px;padding:12px;margin-bottom:10px;">
        <p style="font-weight:600;margin:0 0 2px;">${esc(t.coachName)}</p>
        <p style="font-size:12px;color:#64748b;margin:0 0 8px;">Attendance ${t.attendancePercent}% · Coursework ${total > 0 ? `${done}/${total}` : "—"}</p>
        ${outstandingRows}
        ${trackingRow}
      </div>`;
  }).join("");

  const dominantMf = dominantMfForGroup(group);
  const logoUrl = memberFederationLogo(dominantMf);
  const mfLabel = (MEMBER_FEDERATIONS.find(m => m.key === dominantMf) || {}).label || "Football Victoria";

  return `<html>
    <head>
      <title>Course Report - #${esc(group.courseNumber)}</title>
      ${REPORT_STYLE_TAG}
    </head>
    <body>
      <div class="page">
        <div class="header">
          <div class="header-icon"><img src="${logoUrl}" alt="${esc(mfLabel)} logo" /></div>
          <div>
            <h1>Course Report — #${esc(group.courseNumber)}</h1>
            <p class="subtitle">${esc(group.courseTitle)}</p>
          </div>
          <span class="type-badge">${incompleteOnly ? `Outstanding (${rows.length} of ${group.records.length})` : `All Coaches (${rows.length})`}</span>
        </div>
        <p style="color:#64748b;margin:-6px 0 16px;font-size:12.5px;">Generated ${new Date().toLocaleDateString("en-GB")}</p>
        ${candidateSections || '<p style="font-size:13px;color:#64748b;">No coaches to show.</p>'}
      </div>
    </body>
  </html>`;
}

// A short, focused document for a single candidate listing just what's
// still outstanding — meant to be attached to an email telling them what
// they still need to finish, rather than the full combined report.
function buildOutstandingCandidateHtml(task, coach) {
  const esc = (s) => (s || "").toString().replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const { done, total } = courseworkProgress(task, coach?.topics);
  const items = total > 0 ? courseworkItems(task, coach?.topics, task.team) : [];
  const outstanding = items.filter(i => !i.done);
  const outstandingRows = outstanding.map(i => {
    return `<tr><td style="padding:6px 8px;border:1px solid #ddd;">☐ ${itemLabelHtml(i)}${i.outcome === "Not Yet Competent" ? ` <span style="color:#64748b;font-size:12px;">(Not Yet Competent — needs a re-observation)</span>` : ""}${itemNoteHtml(task, i.label)}</td></tr>`;
  }).join("");
  return `<html><head><title>${esc(task.coachName)} - Items Outstanding</title></head><body style="margin:0;font-family:-apple-system,Helvetica,Arial,sans-serif;color:#1e293b;padding:28px;">
    <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;border-bottom:2px solid #0f172a;padding-bottom:16px;margin-bottom:20px;">
      <div style="width:44px;height:44px;border-radius:9px;background:#fff;border:1px solid #e2e8f0;display:flex;align-items:center;justify-content:center;flex-shrink:0;overflow:hidden;"><img src="/api/logo-proxy?url=${encodeURIComponent(memberFederationLogo(task.memberFederation))}" alt="${esc((MEMBER_FEDERATIONS.find(m => m.key === task.memberFederation) || {}).label || "Football Victoria")} logo" style="max-width:100%;max-height:100%;object-fit:contain;" /></div>
      <div style="flex:1;">
        <h1 style="margin:0;font-size:21px;">${esc(task.coachName)}</h1>
        <p style="color:#64748b;margin:2px 0 0;font-size:13px;">${esc(task.courseTitle)}${task.courseNumber ? ` (#${esc(task.courseNumber)})` : ""}</p>
      </div>
      ${task.memberFederation !== "FA" ? `<div style="width:44px;height:44px;border-radius:9px;background:#fff;border:1px solid #e2e8f0;display:flex;align-items:center;justify-content:center;flex-shrink:0;overflow:hidden;"><img src="/api/logo-proxy?url=${encodeURIComponent((MEMBER_FEDERATIONS.find(m => m.key === "FA") || {}).logoUrl || "")}" alt="Football Australia logo" style="max-width:100%;max-height:100%;object-fit:contain;" /></div>` : ""}
    </div>
    <p style="font-size:13px;margin:0 0 20px 0;">Attendance: <strong>${task.attendancePercent}%</strong> · Online Modules: <strong>${task.onlineModulesPercent || 0}%</strong> · Coursework: <strong>${total > 0 ? `${done}/${total}` : "—"}</strong></p>
    <h2 style="margin:0 0 8px 0;">Still to Complete</h2>
    ${outstandingRows
      ? `<table style="width:100%;border-collapse:collapse;font-size:13px;">${outstandingRows}</table>`
      : '<p style="font-size:13px;color:#059669;font-weight:600;">Everything is complete.</p>'}
    ${(() => {
      const eng = hasEngagement(task) ? (task.blockEngagement || {}) : {};
      const blockNoteEntries = [...new Set([...Object.keys(task.blockNotes || {}), ...Object.keys(eng)])]
        .filter(block => ((task.blockNotes || {})[block] || "").trim() || eng[block] !== undefined)
        .sort()
        .map(block => [block, (task.blockNotes || {})[block] || ""]);
      if (!blockNoteEntries.length) return "";
      const rows = blockNoteEntries.map(([block, note]) => {
        const status = normProgress((task.blockStatuses || {})[block]);
        const engText = eng[block] !== undefined ? `Classroom engagement ${eng[block]}/3` : "";
        return `<tr><td style="padding:6px 8px;border:1px solid #ddd;width:130px;font-weight:600;vertical-align:top;">${esc(block)}${status ? `<br/><span style="font-weight:400;color:#64748b;">${esc(status)}</span>` : ""}${engText ? `<br/><span style="font-weight:400;color:#64748b;">${esc(engText)}</span>` : ""}</td><td style="padding:6px 8px;border:1px solid #ddd;white-space:pre-wrap;">${esc(note)}</td></tr>`;
      }).join("");
      return `<h2 style="margin:20px 0 8px 0;">Progress Notes</h2><table style="width:100%;border-collapse:collapse;font-size:13px;">${rows}</table>`;
    })()}
  </body></html>`;
}

// Drawn as SVG / CSS rather than emoji glyphs, which come out blank in the
// server-rendered PDF (no emoji font on the headless browser).
const PDF_TICK_SVG = '<svg width="14" height="14" viewBox="0 0 14 14" style="vertical-align:-2px"><path d="M2 7.5l3.2 3.2L12 3.8" fill="none" stroke="#059669" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const PDF_EMPTY_BOX = '<span style="display:inline-block;width:11px;height:11px;border:1.5px solid #94a3b8;border-radius:2px;vertical-align:-1px"></span>';
function buildCandidateHtml(task, coach, observations, proxyLogos = false) {
  const logoSrc = (u) => proxyLogos ? `/api/logo-proxy?url=${encodeURIComponent(u || "")}` : (u || "");
  const esc = (s) => (s || "").toString().replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const { done, total } = courseworkProgress(task, coach?.topics);
  const items = total > 0 ? courseworkItems(task, coach?.topics, task.team) : [];
  const checklistRows = items.map(i =>
    `<tr><td style="padding:8px 10px;border-bottom:1px solid #e2e8f0;">${i.done ? PDF_TICK_SVG : PDF_EMPTY_BOX} ${itemLabelHtml(i)}${i.done ? "" : itemNoteHtml(task, i.label)}</td><td style="padding:8px 10px;border-bottom:1px solid #e2e8f0;white-space:nowrap;${i.outcome === "Not Yet Competent" ? "color:#64748b;" : ""}">${esc(i.outcome) || (i.done ? PDF_TICK_SVG : "—")}</td></tr>`
  ).join("");
  const cnTask = (task.courseNumber || "").trim();
  const forThisCourse = (observations || []).filter(o =>
    o.coachId === task.coachId && (cnTask
      ? cnEq(o.courseNumber, cnTask)
      : (o.formalCourseName || "") === task.courseTitle))
    .sort((a, b) => new Date(a.date || 0) - new Date(b.date || 0));
  const matchingReports = forThisCourse.filter(o => o.status !== "draft");
  const logoUrl = logoSrc(memberFederationLogo(task.memberFederation));
  const reportSections = matchingReports.map(o => {
    return `
      <div class="section" style="page-break-before: always;">
        <p class="section-title"><span>Observation — ${o.date ? new Date(o.date).toLocaleDateString("en-GB") : "—"}${o.sessionTopic ? " · " + esc(o.sessionTopic) : ""}</span></p>
        ${buildObservationInnerHtml(o)}
      </div>`;
  }).join("");
  return `<html>
    <head>
      <title>${esc(task.coachName)} - Observation History</title>
      ${REPORT_STYLE_TAG}
    </head>
    <body>
      <div class="page">
        <div class="header">
          <div class="header-icon"><img src="${logoUrl}" alt="${esc((MEMBER_FEDERATIONS.find(m => m.key === task.memberFederation) || {}).label || "Football Victoria")} logo" /></div>
          <div>
            <h1>${esc(task.coachName)}</h1>
            <p class="subtitle">${esc(task.courseTitle)}${task.courseNumber ? ` (#${esc(task.courseNumber)})` : ""}</p>
          </div>
          <span class="type-badge">Coaches Progress &amp; Observation History</span>
          ${task.memberFederation !== "FA" ? `<div class="header-icon"><img src="${logoSrc((MEMBER_FEDERATIONS.find(m => m.key === "FA") || {}).logoUrl)}" alt="Football Australia logo" /></div>` : ""}
        </div>

        <div class="section">
          <p class="section-title">Coaches Progress Checklist</p>
          <p style="font-size:13px;margin:0 0 10px;">Attendance: <strong>${task.attendancePercent}%</strong> · Online Modules: <strong>${task.onlineModulesPercent || 0}%</strong> · Coursework: <strong>${total > 0 ? `${done}/${total}` : "—"}</strong></p>
          ${checklistRows ? `<table style="width:100%;border-collapse:collapse;font-size:13px;">${checklistRows}</table>` : ""}
        </div>

        <div class="section">
          <p class="section-title">Observation Reports (${matchingReports.length})</p>
          ${matchingReports.length === 0 ? `<p style="font-size:13px;color:#64748b;">No observation reports linked to this course yet.</p>` : `<p style="font-size:12.5px;color:#64748b;margin:0;">Full reports follow, one per page.</p>`}
        </div>
      ${reportSections}
      </div>
    </body>
  </html>`;
}

// Read-only list of every risk category that has been assessed, with its typical hazards,
// standard controls and standard ratings. Open to every signed-in CET and admin as a
// reference when making tricky decisions; editing stays in RAPA > Admin (Full Admin).
function LibraryCard({ c, session, proposals, saveProposals }) {
  const [open, setOpen] = useState(false);
  const [suggesting, setSuggesting] = useState(false);
  const [sControls, setSControls] = useState("");
  const [sR1, setSR1] = useState("");
  const [sR2, setSR2] = useState("");
  const [sWhy, setSWhy] = useState("");
  const [sent, setSent] = useState(false);
  const badge = (label, r) => r ? <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border ${rapaRatingBadgeClass(r)}`}>{label}: {r}</span> : null;
  function sendSuggestion() {
    if (!(sControls.trim() || sR1 || sR2 || sWhy.trim())) return;
    saveProposals([...(proposals || []), {
      ...emptyRapaProposalForm(), id: uid(), name: `${c.label} (amendment suggested)`, category: c.key,
      desc: sWhy.trim(), controls: sControls.trim(), suggestedRating1: sR1, suggestedRating2: sR2,
      proposedById: session && session.kind === "cet" && session.cet ? session.cet.id : "",
      proposedByName: (session && session.name) || "", date: todayLocalISO(), status: "pending",
    }]);
    setSent(true); setSuggesting(false); setSControls(""); setSR1(""); setSR2(""); setSWhy("");
  }
  return (
    <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-2">
      <div className="flex items-start justify-between gap-3">
        <p className="text-sm font-semibold text-slate-900">{c.label}</p>
        <div className="flex gap-1.5 shrink-0 flex-wrap justify-end">{badge("Initial Risk", c.stdRating1)}{badge("After Action", c.stdRating2)}</div>
      </div>
      {c.controls && <p className="text-xs text-slate-600"><span className="font-semibold text-slate-700">Actions to take (standard controls):</span> {c.controls}</p>}
      {c.typical && <p className="text-xs text-slate-600"><span className="font-semibold text-slate-700">Typical hazards:</span> {c.typical}</p>}
      <button onClick={() => setOpen(o => !o)} className="text-xs font-semibold text-blue-700 hover:underline">{open ? "Hide full risk assessment" : "View full risk assessment"}</button>
      {open && (
        <div className="border border-slate-200 rounded-lg overflow-hidden text-xs">
          {[["Hazard", c.label], ["What can go wrong", c.typical || "—"], ["Initial Risk (before action)", c.stdRating1 || "Rated per session"],
            ["Actions to take", c.controls || "—"], ["After Action (what is left)", c.stdRating2 || "Rated per session"]].map(([k, v]) => (
            <div key={k} className="grid grid-cols-3 border-b border-slate-100 last:border-0">
              <div className="bg-slate-50 px-3 py-2 font-semibold text-slate-700">{k}</div>
              <div className="col-span-2 px-3 py-2 text-slate-700">{v}</div>
            </div>
          ))}
          <p className="px-3 py-2 text-[11px] text-slate-500 bg-slate-50">This is the standard assessment for this hazard. Each session's own assessment (who, where, when, sign-off) is under RAPA.</p>
        </div>
      )}
      {sent && <p className="text-xs text-emerald-700 font-medium">Suggestion sent to a Full Admin for approval.</p>}
      {!suggesting ? (
        <button onClick={() => { setSuggesting(true); setSent(false); }} className="text-xs font-semibold text-slate-600 hover:text-blue-700">Suggest an amendment</button>
      ) : (
        <div className="border border-slate-200 rounded-lg p-3 space-y-2 bg-slate-50">
          <textarea value={sControls} onChange={e => setSControls(e.target.value)} rows={3} placeholder="Suggested actions (replaces the standard controls if approved)" className="w-full border border-slate-300 rounded-lg px-3 py-2 text-xs bg-white" />
          <div className="grid grid-cols-2 gap-2">
            <select value={sR1} onChange={e => setSR1(e.target.value)} className="border border-slate-300 rounded-lg px-2 py-2 text-xs bg-white"><option value="">Initial Risk: no change</option>{RAPA_RATING_NAMES.map(r => <option key={r} value={r}>{r}</option>)}</select>
            <select value={sR2} onChange={e => setSR2(e.target.value)} className="border border-slate-300 rounded-lg px-2 py-2 text-xs bg-white"><option value="">After Action: no change</option>{RAPA_RATING_NAMES.map(r => <option key={r} value={r}>{r}</option>)}</select>
          </div>
          <textarea value={sWhy} onChange={e => setSWhy(e.target.value)} rows={2} placeholder="Why should this change?" className="w-full border border-slate-300 rounded-lg px-3 py-2 text-xs bg-white" />
          <div className="flex gap-2">
            <button onClick={sendSuggestion} className="px-3 py-1.5 text-xs font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800">Send for approval</button>
            <button onClick={() => setSuggesting(false)} className="px-3 py-1.5 text-xs font-semibold text-slate-600">Cancel</button>
          </div>
        </div>
      )}
    </div>
  );
}

function RiskLibraryTab({ catalogue, session, rapaProposals, saveRapaProposals }) {
  const [q, setQ] = useState("");
  const needle = q.trim().toLowerCase();
  const items = Object.entries(catalogue || {})
    .map(([key, c]) => ({ key, ...c }))
    .filter(c => !needle || [c.label, c.typical, c.controls].some(t => (t || "").toLowerCase().includes(needle)));
  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-xl font-bold text-slate-900">Risk Library</h2>
        <p className="text-sm text-slate-500">Risks already assessed, with their standard controls and ratings. Use it as a reference when a decision is tricky.</p>
      </div>
      <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
        <p className="text-sm font-semibold text-slate-900">How to read the ratings</p>
        <p className="text-xs text-slate-600"><span className="font-semibold text-slate-700">Initial Risk:</span> how serious the risk is before any action is taken, as if nothing was done about it.</p>
        <p className="text-xs text-slate-600"><span className="font-semibold text-slate-700">After Action:</span> how serious the risk still is once the actions (controls) below are in place. It is what is left over, so it should be lower than the Initial Risk.</p>
        <p className="text-xs text-slate-500">Think of a wet, slippery floor: unmarked it is a High Initial Risk; after a wet-floor sign, a mop and non-slip mats it drops to Low After Action.</p>
        <div className="overflow-x-auto">
          <table className="text-xs border-collapse">
            <thead>
              <tr>
                <th className="p-1.5 text-left text-slate-500 font-semibold">Likelihood \ Consequence</th>
                {RAPA_CONSEQUENCES.map(c => <th key={c} className="p-1.5 text-slate-600 font-semibold">{c}</th>)}
              </tr>
            </thead>
            <tbody>
              {RAPA_LIKELIHOODS.map((l, li) => (
                <tr key={l}>
                  <th className="p-1.5 text-left text-slate-600 font-semibold whitespace-nowrap">{l}</th>
                  {RAPA_CONSEQUENCES.map((c, ci) => (
                    <td key={c} className="p-1">
                      <span className={`block text-center text-[10px] font-semibold px-2 py-1 rounded border ${rapaRatingBadgeClass(RAPA_RATING_GRID[li][ci])}`}>{RAPA_RATING_GRID[li][ci]}</span>
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      <div className="relative">
        <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
        <input value={q} onChange={e => setQ(e.target.value)} placeholder="Search risks, hazards or controls" className="w-full border border-slate-300 rounded-lg pl-9 pr-3 py-2 text-sm" />
      </div>
      {items.length === 0 ? (
        <p className="text-sm text-slate-500">No risks match your search.</p>
      ) : items.map(c => (
        <LibraryCard key={c.key} c={c} session={session} proposals={rapaProposals} saveProposals={saveRapaProposals} />
      ))}
    </div>
  );
}

function RapaTab({ session, educators, adminSettings, adminLockouts, recordAdminAttempt,
  rapaAssessments, saveRapaAssessments, rapaIncidents, saveRapaIncidents,
  rapaProposals, saveRapaProposals, rapaCatalogue, saveRapaCatalogue }) {

  const catalogue = rapaCatalogue || RAPA_DEFAULT_CATALOGUE;
  const [subTab, setSubTab] = useState("newra");

  // Executive Manager access — mapped to CODA's MA Admin. Shared
  // across every admin-gated action in this tab once unlocked.
  const [masterAuthed, setMasterAuthed] = useState(false);
  const [masterAuthMatch, setMasterAuthMatch] = useState(null);
  const [masterAuthName, setMasterAuthName] = useState("");
  const [masterAuthPin, setMasterAuthPin] = useState("");
  const [masterAuthError, setMasterAuthError] = useState(false);

  async function handleMasterAuth() {
    if (isLockedOut(adminLockouts, masterAuthName)) { setMasterAuthError(true); return; }
    const { match } = await verifyAdmin(masterAuthName, masterAuthPin, "Full Admin tools");
    if (!match || !isMasterAdmin(match)) {
      setMasterAuthError(true);
      return;
    }
    setMasterAuthed(true);
    setMasterAuthMatch(match);
    setMasterAuthError(false);
  }

  function fillAsMaster() {
    return masterAuthed ? masterAuthMatch.name : "";
  }

  // ============ NEW RISK ASSESSMENT ============
  const [raForm, setRaForm] = useState(emptyRapaAssessmentForm());
  const [raEditingId, setRaEditingId] = useState(null);
  const [hzCategory, setHzCategory] = useState("");
  const [hzIdentified, setHzIdentified] = useState("");
  const [hzOwner, setHzOwner] = useState("");
  const [hzFlag, setHzFlag] = useState(false);
  const [hzAccount, setHzAccount] = useState("");
  const [hzSuggest1, setHzSuggest1] = useState("");
  const [hzSuggest2, setHzSuggest2] = useState("");
  const [raSavedMsg, setRaSavedMsg] = useState("");
  const [raSearch, setRaSearch] = useState("");

  function raSetField(k, v) { setRaForm(prev => ({ ...prev, [k]: v })); }
  function selectLeadCet(id) {
    const c = educators.find(e => e.id === id);
    setRaForm(prev => ({ ...prev, leadCetId: id, leadCetName: c ? c.name : "" }));
  }
  function resetHazardEntry() {
    setHzCategory(""); setHzIdentified(""); setHzOwner("");
    setHzFlag(false); setHzAccount(""); setHzSuggest1(""); setHzSuggest2("");
  }
  function addHazardStandard() {
    if (!hzCategory) return;
    const cat = catalogue[hzCategory];
    const hazard = {
      id: uid(), category: hzCategory, categoryLabel: cat.label,
      typical: cat.typical, controls: cat.controls,
      rating1: cat.stdRating1, rating2: cat.stdRating2,
      identified: hzIdentified, owner: hzOwner, flagged: false,
    };
    setRaForm(prev => ({ ...prev, hazards: [...prev.hazards, hazard] }));
    resetHazardEntry();
  }
  function addHazardWithFlag() {
    if (!hzCategory) return;
    const cat = catalogue[hzCategory];
    const assessmentId = raEditingId || raForm.pendingId || uid();
    const proposalId = uid();
    const hazard = {
      id: uid(), category: hzCategory, categoryLabel: cat.label,
      typical: cat.typical, controls: cat.controls,
      rating1: hzSuggest1 || cat.stdRating1, rating2: hzSuggest2 || cat.stdRating2,
      identified: hzIdentified, owner: hzOwner, flagged: true, proposalId,
    };
    setRaForm(prev => ({ ...prev, pendingId: assessmentId, hazards: [...prev.hazards, hazard] }));
    const proposal = {
      ...emptyRapaProposalForm(), id: proposalId, relatedAssessmentId: assessmentId,
      name: `${cat.label} (flagged from #${raForm.session || "session"})`,
      category: hzCategory, desc: hzAccount, controls: "",
      suggestedRating1: hzSuggest1, suggestedRating2: hzSuggest2,
      proposedById: raForm.leadCetId, proposedByName: raForm.leadCetName || raForm.assessorName || "",
      date: todayLocalISO(), status: "pending",
      relatedHazardNote: hzIdentified,
    };
    saveRapaProposals([...rapaProposals, proposal]);
    resetHazardEntry();
  }
  function removeHazard(hazardId) {
    setRaForm(prev => ({ ...prev, hazards: prev.hazards.filter(h => h.id !== hazardId) }));
  }
  function highestRatingOf(hazards) {
    let bestIdx = -1, best = null;
    hazards.forEach(h => {
      [h.rating1, h.rating2].forEach(r => {
        const idx = RAPA_RATING_NAMES.indexOf(r);
        if (idx > bestIdx) { bestIdx = idx; best = r; }
      });
    });
    return best;
  }
  function resetRaForm() {
    setRaForm(emptyRapaAssessmentForm());
    setRaEditingId(null);
    resetHazardEntry();
  }
  function saveAssessment() {
    const record = { ...raForm, id: raEditingId || raForm.pendingId || uid(), updatedAt: new Date().toISOString() };
    if (masterAuthed) {
      if ((record.execSignoff || "").trim() && record.status === "submitted") { record.status = "approved"; record.approvedBy = masterAuthMatch ? masterAuthMatch.name : ""; record.approvedAt = new Date().toISOString(); record.decision = "approved"; record.decidedAt = record.approvedAt; record.decisionSeen = false; }
    } else if (record.status === "approved" || record.status === "returned") {
      // An edit by anyone other than a Full Admin goes back for approval.
      Object.assign(record, { status: "submitted", execSignoff: "", approvedBy: "", approvedAt: "", decision: "", decisionNote: "", decidedAt: "" });
    }
    if (raEditingId) {
      saveRapaAssessments(rapaAssessments.map(a => a.id === raEditingId ? record : a));
    } else {
      saveRapaAssessments([...rapaAssessments, record]);
    }
    setRaSavedMsg(`Risk assessment ${raEditingId ? "updated" : "saved"}.`);
    resetRaForm();
    setTimeout(() => setRaSavedMsg(""), 4000);
  }
  function openAssessment(rec) {
    setRaForm({ ...emptyRapaAssessmentForm(), ...rec });
    setRaEditingId(rec.id);
    setSubTab("newra");
  }
  function raCanSave() {
    return !!(raForm.session.trim() && raForm.date && rapaIsValidDate(raForm.date) && raForm.leadCetId && raForm.assessorName.trim());
  }

  const raFiltered = [...rapaAssessments]
    .filter(a => !raSearch.trim() || (a.session || "").toLowerCase().includes(raSearch.trim().toLowerCase()) || (a.leadCetName || "").toLowerCase().includes(raSearch.trim().toLowerCase()))
    .sort((a, b) => new Date(b.date || 0) - new Date(a.date || 0));

  // ============ INCIDENT REPORT ============
  const [irForm, setIrForm] = useState(emptyRapaIncidentForm());
  const [irEditingId, setIrEditingId] = useState(null);
  const [irSavedMsg, setIrSavedMsg] = useState("");
  const [irSearch, setIrSearch] = useState("");
  const [irErrors, setIrErrors] = useState([]);

  function irSetField(k, v) { setIrForm(prev => ({ ...prev, [k]: v })); }
  function selectIrLeadCoach(id) {
    const c = educators.find(e => e.id === id);
    setIrForm(prev => ({ ...prev, leadCoachId: id, leadCoachName: c ? c.name : "" }));
  }
  function selectIrReporter(id) {
    const c = educators.find(e => e.id === id);
    setIrForm(prev => ({ ...prev, repNameId: id, repName: c ? c.name : "" }));
  }
  function addWitness() {
    setIrForm(prev => ({ ...prev, witnesses: [...prev.witnesses, { id: uid(), name: "", contact: "", statement: "" }] }));
  }
  function updateWitness(id, field, val) {
    setIrForm(prev => ({ ...prev, witnesses: prev.witnesses.map(w => w.id === id ? { ...w, [field]: val } : w) }));
  }
  function removeWitness(id) {
    setIrForm(prev => ({ ...prev, witnesses: prev.witnesses.filter(w => w.id !== id) }));
  }
  function resetIrForm() {
    setIrForm(emptyRapaIncidentForm());
    setIrEditingId(null);
    setIrErrors([]);
  }
  function validateIncident() {
    const required = [
      ["course", "Course / programme name"], ["reportDate", "Date of report"], ["venue", "Venue / location"],
      ["p1Name", "Person 1 full name"], ["p1Age", "Person 1 date of birth / age"], ["p1Contact", "Person 1 contact number"],
      ["incDate", "Date of incident"], ["incTime", "Time of incident"], ["incLoc", "Exact location of incident"],
      ["incActivity", "Activity being undertaken"], ["incDesc", "Description of what happened"],
      ["repName", "Reported by — name"], ["repRole", "Reported by — role"], ["repDate", "Reported by — date"],
    ];
    const missing = required.filter(([k]) => !(irForm[k] || "").toString().trim()).map(([, label]) => label);
    const badFormat = [
      ["reportDate", "Date of report"], ["incDate", "Date of incident"], ["repDate", "Reported by — date"],
    ].filter(([k]) => irForm[k] && !rapaIsValidDate(irForm[k])).map(([, label]) => `${label} (must be DD/MM/YY)`);
    if (irForm.incTime && !rapaIsValidTime(irForm.incTime)) badFormat.push("Time of incident (must be 12-hour, e.g. 6:45pm)");
    setIrErrors([...missing, ...badFormat]);
    return missing.length === 0 && badFormat.length === 0;
  }
  function saveIncident() {
    if (!validateIncident()) return;
    const record = { ...irForm, id: irEditingId || uid(), updatedAt: new Date().toISOString() };
    if (irEditingId) {
      saveRapaIncidents(rapaIncidents.map(i => i.id === irEditingId ? record : i));
    } else {
      saveRapaIncidents([...rapaIncidents, record]);
    }
    setIrSavedMsg(`Incident report ${irEditingId ? "updated" : "submitted"}.`);
    resetIrForm();
    setTimeout(() => setIrSavedMsg(""), 4000);
  }
  function openIncident(rec) {
    setIrForm({ ...emptyRapaIncidentForm(), ...rec });
    setIrEditingId(rec.id);
    setSubTab("incident");
  }

  const irFiltered = [...rapaIncidents]
    .filter(i => !irSearch.trim() || (i.course || "").toLowerCase().includes(irSearch.trim().toLowerCase()) || (i.venue || "").toLowerCase().includes(irSearch.trim().toLowerCase()))
    .sort((a, b) => new Date(b.incDate || 0) - new Date(a.incDate || 0));

  // ============ ADMIN (MA Admin only) ============
  const [catEditingKey, setCatEditingKey] = useState(null);
  const [catDraft, setCatDraft] = useState(null);

  function startEditCatalogue(key) {
    setCatEditingKey(key);
    setCatDraft({ ...catalogue[key] });
  }
  function saveCatalogueEdit() {
    saveRapaCatalogue({ ...catalogue, [catEditingKey]: catDraft });
    setCatEditingKey(null);
    setCatDraft(null);
  }
  function approveProposal(proposalId, applyToCatalogue) {
    const proposal = rapaProposals.find(p => p.id === proposalId);
    if (!proposal) return;
    if (applyToCatalogue) {
      if (proposal.category && catalogue[proposal.category]) {
        const updated = { ...catalogue[proposal.category] };
        if (proposal.suggestedRating1) updated.stdRating1 = proposal.suggestedRating1;
        if (proposal.suggestedRating2) updated.stdRating2 = proposal.suggestedRating2;
        if (proposal.controls) updated.controls = proposal.controls;
        saveRapaCatalogue({ ...catalogue, [proposal.category]: updated });
      } else if ((proposal.name || "").trim()) {
        // A brand-new hazard: add it as its own catalogue category so it appears in future assessments.
        const key = "custom_" + proposal.name.trim().toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 40);
        saveRapaCatalogue({ ...catalogue, [key]: {
          label: proposal.name.trim(), typical: proposal.desc || "", controls: proposal.controls || "",
          stdRating1: proposal.suggestedRating1 || "", stdRating2: proposal.suggestedRating2 || "",
        } });
      }
    }
    // Write the approved hazard back into the risk assessment it was flagged from.
    const src = proposal.relatedAssessmentId && rapaAssessments.find(a => a.id === proposal.relatedAssessmentId);
    if (src && (src.hazards || []).some(h => h.proposalId === proposal.id)) {
      const hazards = src.hazards.map(h => h.proposalId !== proposal.id ? h : {
        ...h, flagged: false, approved: true,
        rating1: proposal.suggestedRating1 || h.rating1, rating2: proposal.suggestedRating2 || h.rating2,
        controls: proposal.controls || h.controls,
      });
      saveRapaAssessments(rapaAssessments.map(a => a.id === src.id ? { ...a, hazards, updatedAt: new Date().toISOString() } : a));
    }
    saveRapaProposals(rapaProposals.map(p => p.id === proposalId ? { ...p, status: "approved", decision: "approved", decidedAt: new Date().toISOString(), decisionBy: (masterAuthMatch && masterAuthMatch.name) || "Full Admin", decisionSeen: false } : p));
  }
  const raIsPending = (a) => a.status === "submitted" && !(a.execSignoff || "").trim();
  function approveAssessment(id) {
    const who = (masterAuthMatch && masterAuthMatch.name) || "Full Admin";
    const now = new Date().toISOString();
    saveRapaAssessments(rapaAssessments.map(a => a.id === id
      ? { ...a, status: "approved", execSignoff: (a.execSignoff || "").trim() || who, approvedBy: who, approvedAt: now, decision: "approved", decisionNote: "", decidedAt: now, decisionSeen: false }
      : a));
  }
  function returnAssessment(id) {
    const note = window.prompt("Why is this being sent back? (the CET will see this)");
    if (note === null) return;
    const who = (masterAuthMatch && masterAuthMatch.name) || "Full Admin";
    saveRapaAssessments(rapaAssessments.map(a => a.id === id
      ? { ...a, status: "returned", execSignoff: "", approvedBy: "", approvedAt: "", decision: "returned", decisionNote: note.trim(), decidedAt: new Date().toISOString(), decisionBy: who, decisionSeen: false }
      : a));
  }
  function rejectProposal(proposalId) {
    saveRapaProposals(rapaProposals.map(p => p.id === proposalId ? { ...p, status: "rejected", decision: "rejected", decidedAt: new Date().toISOString(), decisionBy: (masterAuthMatch && masterAuthMatch.name) || "Full Admin", decisionSeen: false } : p));
  }
  function markEquipRestocked(incidentId) {
    saveRapaIncidents(rapaIncidents.map(i => i.id === incidentId ? { ...i, equipRestocked: true } : i));
  }

  const pendingProposals = rapaProposals.filter(p => p.status === "pending");
  // Section 5 (Injury Details) only shows when "Injury" is ticked in section 4,
  // so numbers after it shift down by one when it's hidden — otherwise the
  // form looks like it's skipped straight from 4 to 6.
  const irSectionNum = {
    witnesses: irForm.typeInjury ? 6 : 5,
    action: irForm.typeInjury ? 7 : 6,
    reported: irForm.typeInjury ? 8 : 7,
  };
  const equipPendingIncidents = rapaIncidents.filter(i => (i.equip || "").trim() && !i.equipRestocked);

  const subTabs = [
    { key: "newra", label: "New Risk Assessment" },
    { key: "myras", label: `My Assessments (${rapaAssessments.length})` },
    { key: "incident", label: "Report Incident" },
    { key: "incidents", label: `Incidents (${rapaIncidents.length})` },
    { key: "admin", label: `Admin${pendingProposals.length > 0 ? ` (${pendingProposals.length})` : ""}` },
  ];

  // Decisions on what this CET lodged (the server only returns their own records).
  const cetUpdates = session && session.kind === "cet" ? [
    ...rapaAssessments.filter(a => a.decision && !a.decisionSeen).map(a => ({ kind: "assessment", rec: a, title: a.session || "your risk assessment" })),
    ...rapaProposals.filter(p => p.decision && !p.decisionSeen).map(p => ({ kind: "proposal", rec: p, title: p.name || "your hazard proposal" })),
  ] : [];
  function dismissUpdate(u) {
    if (u.kind === "assessment") saveRapaAssessments(rapaAssessments.map(a => a.id === u.rec.id ? { ...a, decisionSeen: true } : a));
    else saveRapaProposals(rapaProposals.map(p => p.id === u.rec.id ? { ...p, decisionSeen: true } : p));
  }
  return (
    <div className="space-y-4">
      {cetUpdates.map(u => (
        <div key={u.kind + u.rec.id} className={`flex items-start justify-between gap-3 rounded-lg border px-3 py-2 text-sm ${u.rec.decision === "approved" ? "bg-emerald-50 border-emerald-200 text-emerald-800" : "bg-red-50 border-red-200 text-red-800"}`}>
          <p>
            <span className="font-semibold">{u.rec.decision === "approved" ? "Approved" : u.rec.decision === "returned" ? "Sent back for changes" : "Not approved"}:</span> {u.title}
            {u.rec.decidedAt ? ` · ${new Date(u.rec.decidedAt).toLocaleDateString("en-GB")}` : ""}
            {u.rec.decisionNote ? ` — ${u.rec.decisionNote}` : ""}
          </p>
          <button onClick={() => dismissUpdate(u)} className="text-xs font-semibold whitespace-nowrap underline">Dismiss</button>
        </div>
      ))}
      <div>
        <h2 className="text-xl font-bold text-slate-900">RAPA — Risk Assessment Process App</h2>
        <p className="text-sm text-slate-500">Session risk assessments, incident reporting, and the hazard catalogue used across CODA.</p>
      </div>

      <div className="flex gap-2 flex-wrap border-b border-slate-200 pb-2">
        {subTabs.map(t => (
          <button key={t.key} onClick={() => setSubTab(t.key)}
            className={`text-sm font-semibold px-3 py-1.5 rounded-lg ${subTab === t.key ? "bg-slate-900 text-white" : "text-slate-600 hover:bg-slate-100"}`}>
            {t.label}
          </button>
        ))}
      </div>

      {subTab === "newra" && (
        <div className="space-y-4">
          {raSavedMsg && <p className="text-sm font-medium text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">{raSavedMsg}</p>}
          {raEditingId && (
            <div className="flex items-center justify-between gap-2 bg-indigo-50 border border-indigo-200 rounded-lg px-3 py-2">
              <p className="text-xs text-indigo-700">Editing an existing risk assessment.</p>
              <button onClick={resetRaForm} className="text-xs font-semibold text-indigo-600 hover:text-indigo-700 whitespace-nowrap">Cancel, start new</button>
            </div>
          )}

          <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
            <p className="text-sm font-semibold text-slate-800">Session Details</p>
            <div className="grid sm:grid-cols-3 gap-3">
              <div>
                <label className="text-xs font-medium text-slate-500 mb-1.5 block">Session / Activity</label>
                <input value={raForm.session} onChange={e => raSetField("session", e.target.value)} className="w-full border border-slate-300 rounded-lg px-3 py-2.5 text-sm" />
              </div>
              <div>
                <label className="text-xs font-medium text-slate-500 mb-1.5 block">Course level</label>
                <select value={raForm.courseLevel} onChange={e => raSetField("courseLevel", e.target.value)} className="w-full border border-slate-300 rounded-lg px-3 py-2.5 text-sm bg-white">
                  <option value="">Select course level...</option>
                  {["MiniRoos", "FoF", "FoGK", "FoFu", "Workshop", "Expo", "Gala", "C Diploma", "B Diploma", "A Diploma", "Pro Diploma", "Club (informal)"].map(o => <option key={o} value={o}>{o}</option>)}
                </select>
              </div>
              <div>
                <label className="text-xs font-medium text-slate-500 mb-1.5 block">Venue</label>
                <input value={raForm.venue} onChange={e => raSetField("venue", e.target.value)} className="w-full border border-slate-300 rounded-lg px-3 py-2.5 text-sm" />
              </div>
              <div>
                <label className="text-xs font-medium text-slate-500 mb-1.5 block">Date</label>
                <input type="text" inputMode="numeric" placeholder="DD/MM/YY" value={raForm.date} onChange={e => raSetField("date", rapaMaskDate(e.target.value))}
                  className={`w-full border rounded-lg px-3 py-2.5 text-sm ${raForm.date && !rapaIsValidDate(raForm.date) ? "border-red-400" : "border-slate-300"}`} />
              </div>
              <div>
                <label className="text-xs font-medium text-slate-500 mb-1.5 block">Lead CET / TD</label>
                <select value={raForm.leadCetId} onChange={e => selectLeadCet(e.target.value)} className="w-full border border-slate-300 rounded-lg px-3 py-2.5 text-sm bg-white">
                  <option value="">Select CET...</option>
                  {[...educators].sort((a, b) => a.name.localeCompare(b.name)).map(c => <option key={c.id} value={c.id}>{cetLabel(c.name)}</option>)}
                </select>
              </div>
              <div>
                <label className="text-xs font-medium text-slate-500 mb-1.5 block">Second CET present?</label>
                <select value={raForm.secondCet} onChange={e => raSetField("secondCet", e.target.value)} className="w-full border border-slate-300 rounded-lg px-3 py-2.5 text-sm bg-white">
                  <option value="Y">Yes</option><option value="N">No</option>
                </select>
              </div>
              <div>
                <label className="text-xs font-medium text-slate-500 mb-1.5 block">Age group(s)</label>
                <input value={raForm.ageGroups} onChange={e => raSetField("ageGroups", e.target.value)} className="w-full border border-slate-300 rounded-lg px-3 py-2.5 text-sm" />
              </div>
              <div>
                <label className="text-xs font-medium text-slate-500 mb-1.5 block">No. of participants</label>
                <input type="number" min="0" value={raForm.participants} onChange={e => raSetField("participants", e.target.value)} className="w-full border border-slate-300 rounded-lg px-3 py-2.5 text-sm" />
              </div>
              <div>
                <label className="text-xs font-medium text-slate-500 mb-1.5 block">Member Federation</label>
                <select value={raForm.memberFederation} onChange={e => raSetField("memberFederation", e.target.value)} className="w-full border border-slate-300 rounded-lg px-3 py-2.5 text-sm bg-white">
                  {MEMBER_FEDERATIONS.map(mf => <option key={mf.key} value={mf.key}>{mf.label}</option>)}
                </select>
              </div>
            </div>
          </div>

          <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
            <p className="text-sm font-semibold text-slate-800">Add a Hazard</p>
            <p className="text-xs text-slate-500">Choose a category — the standard information shows below. Use it as-is if it fits, or flag it for the Executive Manager to review.</p>
            <div>
              <label className="text-xs font-medium text-slate-500 mb-1.5 block">Hazard category</label>
              <select value={hzCategory} onChange={e => { setHzCategory(e.target.value); setHzFlag(false); }} className="w-full sm:w-96 border border-slate-300 rounded-lg px-3 py-2.5 text-sm bg-white">
                <option value="">Select a hazard category...</option>
                {Object.entries(catalogue).map(([key, c]) => <option key={key} value={key}>{c.label}</option>)}
              </select>
            </div>
            {hzCategory && (() => {
              const cat = catalogue[hzCategory];
              return (
                <div className="space-y-3 border-t border-slate-100 pt-3">
                  <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-1.5">
                    <p className="text-xs font-bold uppercase tracking-wide text-slate-500">Standard information</p>
                    <p className="text-xs text-slate-600"><span className="font-semibold">Typical hazards:</span> {cat.typical}</p>
                    <p className="text-xs text-slate-600"><span className="font-semibold">Controls:</span> {cat.controls}</p>
                    {cat.stdRating1 && (
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border ${rapaRatingBadgeClass(cat.stdRating1)}`}>Initial Risk: {cat.stdRating1}</span>
                        <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border ${rapaRatingBadgeClass(cat.stdRating2)}`}>After Action: {cat.stdRating2}</span>
                      </div>
                    )}
                  </div>
                  <div>
                    <label className="text-xs font-medium text-slate-500 mb-1.5 block">Hazard identified — your notes for this session</label>
                    <textarea value={hzIdentified} onChange={e => setHzIdentified(e.target.value)} rows={2} className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm" placeholder="Describe the specific instance for this venue/session" />
                  </div>
                  <div>
                    <label className="text-xs font-medium text-slate-500 mb-1.5 block">Action owner / timeframe</label>
                    <input value={hzOwner} onChange={e => setHzOwner(e.target.value)} placeholder="e.g. Lead CET — before first whistle" className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm" />
                  </div>
                  {!hzFlag && (
                    <button onClick={addHazardStandard} className="bg-slate-900 text-white text-sm font-semibold px-4 py-2 rounded-lg hover:bg-slate-800">
                      Add to assessment (standard rating)
                    </button>
                  )}
                  <label className="flex items-center gap-2 text-sm text-slate-700 cursor-pointer border-t border-slate-100 pt-3">
                    <input type="checkbox" checked={hzFlag} onChange={() => setHzFlag(f => !f)} className="rounded border-slate-300" />
                    The standard information doesn't adequately cover this situation
                  </label>
                  {hzFlag && (
                    <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 space-y-2">
                      <p className="text-xs text-amber-700">Describe what's different below. The Executive Manager reviews this and updates the standard rating and controls — your suggested rating is advisory, not final.</p>
                      <div>
                        <label className="text-xs font-medium text-slate-500 mb-1.5 block">Your account — what's missing or different, and why</label>
                        <textarea value={hzAccount} onChange={e => setHzAccount(e.target.value)} rows={2} className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm" />
                      </div>
                      <div className="grid sm:grid-cols-2 gap-2">
                        <div>
                          <label className="text-xs font-medium text-slate-500 mb-1.5 block">Suggested initial rating (optional)</label>
                          <select value={hzSuggest1} onChange={e => setHzSuggest1(e.target.value)} className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm bg-white">
                            <option value="">—</option>
                            {RAPA_RATING_NAMES.map(r => <option key={r} value={r}>{r}</option>)}
                          </select>
                        </div>
                        <div>
                          <label className="text-xs font-medium text-slate-500 mb-1.5 block">Suggested residual rating (optional)</label>
                          <select value={hzSuggest2} onChange={e => setHzSuggest2(e.target.value)} className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm bg-white">
                            <option value="">—</option>
                            {RAPA_RATING_NAMES.map(r => <option key={r} value={r}>{r}</option>)}
                          </select>
                        </div>
                      </div>
                      <button onClick={addHazardWithFlag} className="bg-amber-600 text-white text-sm font-semibold px-4 py-2 rounded-lg hover:bg-amber-700">
                        Add to assessment &amp; submit for review
                      </button>
                    </div>
                  )}
                </div>
              );
            })()}
          </div>

          {raForm.hazards.length > 0 && (
            <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-2">
              <p className="text-sm font-semibold text-slate-800">Hazards in this Assessment ({raForm.hazards.length})</p>
              {raForm.hazards.map(h => (
                <div key={h.id} className="flex items-start justify-between gap-2 bg-slate-50 rounded-lg px-3 py-2">
                  <div>
                    <p className="text-sm font-medium text-slate-800">{h.categoryLabel}{h.flagged && <span className="text-[10px] font-bold text-amber-600 bg-amber-100 px-1.5 py-0.5 rounded-full ml-1.5">FLAGGED</span>}</p>
                    {h.identified && <p className="text-xs text-slate-500">{h.identified}</p>}
                    <div className="flex items-center gap-1.5 mt-1">
                      <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border ${rapaRatingBadgeClass(h.rating1)}`}>Initial Risk: {h.rating1 || "—"}</span>
                      <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border ${rapaRatingBadgeClass(h.rating2)}`}>After Action: {h.rating2 || "—"}</span>
                    </div>
                  </div>
                  <button onClick={() => removeHazard(h.id)} className="text-slate-300 hover:text-red-600 shrink-0"><X className="w-4 h-4" /></button>
                </div>
              ))}
              <p className="text-xs text-slate-500 pt-1">Highest rating so far: <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border ${rapaRatingBadgeClass(highestRatingOf(raForm.hazards))}`}>{highestRatingOf(raForm.hazards) || "—"}</span></p>
            </div>
          )}

          <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
            <p className="text-sm font-semibold text-slate-800">Sign-off &amp; Save</p>
            <div className="grid sm:grid-cols-3 gap-3">
              <div>
                <label className="text-xs font-medium text-slate-500 mb-1.5 block">Assessment carried out by (name)</label>
                <input value={raForm.assessorName} onChange={e => raSetField("assessorName", e.target.value)} className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm" />
              </div>
              <div>
                <label className="text-xs font-medium text-slate-500 mb-1.5 block">Date assessed</label>
                <input type="text" inputMode="numeric" placeholder="DD/MM/YY" value={raForm.assessorDate} onChange={e => raSetField("assessorDate", rapaMaskDate(e.target.value))}
                  className={`w-full border rounded-lg px-3 py-2 text-sm ${raForm.assessorDate && !rapaIsValidDate(raForm.assessorDate) ? "border-red-400" : "border-slate-300"}`} />
              </div>
              <div>
                <label className="text-xs font-medium text-slate-500 mb-1.5 block">Executive Manager sign-off (if required)</label>
                <input value={raForm.execSignoff} onChange={e => raSetField("execSignoff", e.target.value)} className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm mb-1.5" />
                {masterAuthed && (
                  <button type="button" onClick={() => raSetField("execSignoff", fillAsMaster())} className="text-xs font-semibold text-indigo-600 hover:text-indigo-700">Sign as {masterAuthMatch.name}</button>
                )}
              </div>
            </div>
            {!raCanSave() && (
              <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                Still needed before saving: {[
                  !raForm.session.trim() && "Session / Activity",
                  !raForm.date ? "Date" : !rapaIsValidDate(raForm.date) && "Date (must be DD/MM/YY)",
                  !raForm.leadCetId && "Lead CET / TD",
                  !raForm.assessorName.trim() && "Assessment carried out by (name)",
                ].filter(Boolean).join(", ")}.
              </p>
            )}
            <button onClick={saveAssessment} disabled={!raCanSave()} className="bg-slate-900 text-white px-6 py-2.5 rounded-lg text-sm font-semibold hover:bg-slate-800 disabled:bg-slate-300">
              Save Risk Assessment
            </button>
          </div>
        </div>
      )}

      {subTab === "myras" && (
        <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <p className="text-sm font-semibold text-slate-800">Saved Risk Assessments</p>
            <input value={raSearch} onChange={e => setRaSearch(e.target.value)} placeholder="Search session or CET..." className="border border-slate-300 rounded-lg px-3 py-1.5 text-xs w-56" />
          </div>
          {raFiltered.length === 0 ? (
            <p className="text-xs text-slate-500">No risk assessments saved yet.</p>
          ) : (
            <div className="space-y-1.5">
              {raFiltered.map(a => (
                <div key={a.id} className="flex items-center justify-between gap-2 bg-slate-50 rounded-lg px-3 py-2">
                  <div>
                    <p className="text-sm font-medium text-slate-800">{a.session || "(untitled session)"} {a.status === "returned" ? <span className="ml-1 text-[10px] font-semibold px-2 py-0.5 rounded-full border bg-red-50 text-red-700 border-red-200">Sent back</span> : raIsPending(a) ? <span className="ml-1 text-[10px] font-semibold px-2 py-0.5 rounded-full border bg-amber-50 text-amber-700 border-amber-200">Awaiting approval</span> : a.status !== "draft" && <span className="ml-1 text-[10px] font-semibold px-2 py-0.5 rounded-full border bg-emerald-50 text-emerald-700 border-emerald-200">Approved</span>}</p>
                    <p className="text-xs text-slate-500">{a.leadCetName} · {a.venue}{a.date ? ` · ${new Date(a.date).toLocaleDateString("en-GB")}` : ""} · {(a.hazards || []).length} hazard{(a.hazards || []).length === 1 ? "" : "s"}</p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {highestRatingOf(a.hazards || []) && <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border ${rapaRatingBadgeClass(highestRatingOf(a.hazards || []))}`}>{highestRatingOf(a.hazards || [])}</span>}
                    <button onClick={() => openAssessment(a)} className="text-xs font-semibold text-indigo-600 hover:text-indigo-700">Open</button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {subTab === "incident" && (
        <div className="space-y-4">
          {irSavedMsg && <p className="text-sm font-medium text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">{irSavedMsg}</p>}
          {irErrors.length > 0 && (
            <div className="bg-red-50 border border-red-200 rounded-lg px-3 py-2">
              <p className="text-xs font-semibold text-red-700 mb-1">Please complete before submitting:</p>
              <ul className="text-xs text-red-600 list-disc list-inside">{irErrors.map((e, i) => <li key={i}>{e}</li>)}</ul>
            </div>
          )}

          <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
            <p className="text-sm font-semibold text-slate-800">1. Course &amp; Session</p>
            <div className="grid sm:grid-cols-3 gap-3">
              <div><label className="text-xs font-medium text-slate-500 mb-1.5 block">Course / programme name *</label><input value={irForm.course} onChange={e => irSetField("course", e.target.value)} className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm" /></div>
              <div><label className="text-xs font-medium text-slate-500 mb-1.5 block">Course reference / booking no.</label><input value={irForm.ref} onChange={e => irSetField("ref", e.target.value)} className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm" /></div>
              <div><label className="text-xs font-medium text-slate-500 mb-1.5 block">Date of report *</label><input type="text" inputMode="numeric" placeholder="DD/MM/YY" value={irForm.reportDate} onChange={e => irSetField("reportDate", rapaMaskDate(e.target.value))} className={`w-full border rounded-lg px-3 py-2 text-sm ${irForm.reportDate && !rapaIsValidDate(irForm.reportDate) ? "border-red-400" : "border-slate-300"}`} /></div>
              <div><label className="text-xs font-medium text-slate-500 mb-1.5 block">Venue / location *</label><input value={irForm.venue} onChange={e => irSetField("venue", e.target.value)} className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm" /></div>
              <div>
                <label className="text-xs font-medium text-slate-500 mb-1.5 block">Lead CET / Coach</label>
                <select value={irForm.leadCoachId} onChange={e => selectIrLeadCoach(e.target.value)} className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm bg-white">
                  <option value="">Select CET...</option>
                  {[...educators].sort((a, b) => a.name.localeCompare(b.name)).map(c => <option key={c.id} value={c.id}>{cetLabel(c.name)}</option>)}
                </select>
              </div>
              <div>
                <label className="text-xs font-medium text-slate-500 mb-1.5 block">Member Federation</label>
                <select value={irForm.memberFederation} onChange={e => irSetField("memberFederation", e.target.value)} className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm bg-white">
                  {MEMBER_FEDERATIONS.map(mf => <option key={mf.key} value={mf.key}>{mf.label}</option>)}
                </select>
              </div>
            </div>
          </div>

          <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
            <p className="text-sm font-semibold text-slate-800">2. Person Involved (Primary) *</p>
            <div className="grid sm:grid-cols-3 gap-3">
              <div><label className="text-xs font-medium text-slate-500 mb-1.5 block">Full name *</label><input value={irForm.p1Name} onChange={e => irSetField("p1Name", e.target.value)} className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm" /></div>
              <div><label className="text-xs font-medium text-slate-500 mb-1.5 block">Date of birth / age *</label><input value={irForm.p1Age} onChange={e => irSetField("p1Age", e.target.value)} className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm" /></div>
              <div>
                <label className="text-xs font-medium text-slate-500 mb-1.5 block">Role</label>
                <select value={irForm.p1Role} onChange={e => irSetField("p1Role", e.target.value)} className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm bg-white">
                  {["Participant", "Coach", "Volunteer", "Spectator", "Other"].map(o => <option key={o}>{o}</option>)}
                </select>
              </div>
              <div><label className="text-xs font-medium text-slate-500 mb-1.5 block">Contact number *</label><input value={irForm.p1Contact} onChange={e => irSetField("p1Contact", rapaMaskAlphanumeric(e.target.value))} className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm" /></div>
              <div><label className="text-xs font-medium text-slate-500 mb-1.5 block">Address</label><input value={irForm.p1Address} onChange={e => irSetField("p1Address", e.target.value)} className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm" /></div>
              <div><label className="text-xs font-medium text-slate-500 mb-1.5 block">Emergency contact name &amp; number</label><input value={irForm.p1Emergency} onChange={e => irSetField("p1Emergency", e.target.value)} className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm" /></div>
              <div className="sm:col-span-3"><label className="text-xs font-medium text-slate-500 mb-1.5 block">Parent/guardian informed? (if under 18) — name &amp; method of contact</label><input value={irForm.p1Parent} onChange={e => irSetField("p1Parent", e.target.value)} className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm" /></div>
            </div>
          </div>

          <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
            <p className="text-sm font-semibold text-slate-800">3. Person Involved (Secondary, optional)</p>
            <div className="grid sm:grid-cols-3 gap-3">
              <div><label className="text-xs font-medium text-slate-500 mb-1.5 block">Full name</label><input value={irForm.p2Name} onChange={e => irSetField("p2Name", e.target.value)} className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm" /></div>
              <div><label className="text-xs font-medium text-slate-500 mb-1.5 block">Date of birth / age</label><input value={irForm.p2Age} onChange={e => irSetField("p2Age", e.target.value)} className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm" /></div>
              <div>
                <label className="text-xs font-medium text-slate-500 mb-1.5 block">Role</label>
                <select value={irForm.p2Role} onChange={e => irSetField("p2Role", e.target.value)} className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm bg-white">
                  <option value="">—</option>{["Participant", "Coach", "Volunteer", "Spectator", "Other"].map(o => <option key={o}>{o}</option>)}
                </select>
              </div>
              <div><label className="text-xs font-medium text-slate-500 mb-1.5 block">Contact number</label><input value={irForm.p2Contact} onChange={e => irSetField("p2Contact", rapaMaskAlphanumeric(e.target.value))} className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm" /></div>
              <div><label className="text-xs font-medium text-slate-500 mb-1.5 block">Address</label><input value={irForm.p2Address} onChange={e => irSetField("p2Address", e.target.value)} className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm" /></div>
              <div><label className="text-xs font-medium text-slate-500 mb-1.5 block">Emergency contact name &amp; number</label><input value={irForm.p2Emergency} onChange={e => irSetField("p2Emergency", e.target.value)} className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm" /></div>
              <div className="sm:col-span-3"><label className="text-xs font-medium text-slate-500 mb-1.5 block">Parent/guardian informed? (if under 18) — name &amp; method of contact</label><input value={irForm.p2Parent} onChange={e => irSetField("p2Parent", e.target.value)} className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm" /></div>
            </div>
          </div>

          <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
            <p className="text-sm font-semibold text-slate-800">4. Incident Details</p>
            <div className="grid sm:grid-cols-3 gap-3">
              <div><label className="text-xs font-medium text-slate-500 mb-1.5 block">Date of incident *</label><input type="text" inputMode="numeric" placeholder="DD/MM/YY" value={irForm.incDate} onChange={e => irSetField("incDate", rapaMaskDate(e.target.value))} className={`w-full border rounded-lg px-3 py-2 text-sm ${irForm.incDate && !rapaIsValidDate(irForm.incDate) ? "border-red-400" : "border-slate-300"}`} /></div>
              <div><label className="text-xs font-medium text-slate-500 mb-1.5 block">Time of incident *</label><input value={irForm.incTime} onChange={e => irSetField("incTime", rapaMaskTime(e.target.value))} placeholder="e.g. 6:45pm" className={`w-full border rounded-lg px-3 py-2 text-sm ${irForm.incTime && !rapaIsValidTime(irForm.incTime) ? "border-red-400" : "border-slate-300"}`} /></div>
              <div><label className="text-xs font-medium text-slate-500 mb-1.5 block">Exact location *</label><input value={irForm.incLoc} onChange={e => irSetField("incLoc", e.target.value)} className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm" /></div>
            </div>
            <div><label className="text-xs font-medium text-slate-500 mb-1.5 block">Activity being undertaken at the time *</label><input value={irForm.incActivity} onChange={e => irSetField("incActivity", e.target.value)} className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm" /></div>
            <div><label className="text-xs font-medium text-slate-500 mb-1.5 block">Description of what happened *</label><VoiceTextarea value={irForm.incDesc} onChange={e => irSetField("incDesc", e.target.value)} rows={3} className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm" /></div>
            <div>
              <p className="text-xs font-medium text-slate-500 mb-1.5">Type of incident</p>
              <div className="flex gap-2 flex-wrap">
                {[["typeInjury", "Injury"], ["typeNearMiss", "Near miss / no injury"], ["typeEquip", "Equipment / property damage"], ["typeBehaviour", "Behavioural / conduct issue"], ["typeEnv", "Environmental"], ["typeOther", "Other"]].map(([key, label]) => (
                  <label key={key} className="flex items-center gap-1.5 text-xs font-medium text-slate-600 bg-slate-50 border border-slate-200 rounded-full px-2.5 py-1 cursor-pointer">
                    <input type="checkbox" checked={irForm[key]} onChange={() => irSetField(key, !irForm[key])} className="rounded border-slate-300" /> {label}
                  </label>
                ))}
              </div>
              {irForm.typeOther && <input value={irForm.typeOtherSpec} onChange={e => irSetField("typeOtherSpec", e.target.value)} placeholder="Please specify" className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm mt-2" />}
            </div>
          </div>

          {irForm.typeInjury && (
            <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
              <p className="text-sm font-semibold text-slate-800">5. Injury Details</p>
              <div className="grid sm:grid-cols-3 gap-3">
                <div><label className="text-xs font-medium text-slate-500 mb-1.5 block">Nature of injury</label><input value={irForm.injNature} onChange={e => irSetField("injNature", e.target.value)} className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm" /></div>
                <div><label className="text-xs font-medium text-slate-500 mb-1.5 block">Body part(s) affected</label><input value={irForm.injPart} onChange={e => irSetField("injPart", e.target.value)} className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm" /></div>
                <div><label className="text-xs font-medium text-slate-500 mb-1.5 block">First aid given?</label><select value={irForm.injFirstAid} onChange={e => irSetField("injFirstAid", e.target.value)} className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm bg-white"><option value="">—</option><option>Yes</option><option>No</option></select></div>
                <div><label className="text-xs font-medium text-slate-500 mb-1.5 block">First aider name</label><input value={irForm.injFirstAider} onChange={e => irSetField("injFirstAider", e.target.value)} className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm" /></div>
                <div><label className="text-xs font-medium text-slate-500 mb-1.5 block">Ambulance / 111 / GP called?</label><select value={irForm.injAmbulance} onChange={e => irSetField("injAmbulance", e.target.value)} className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm bg-white"><option value="">—</option><option>Yes</option><option>No</option></select></div>
                <div className="sm:col-span-3"><label className="text-xs font-medium text-slate-500 mb-1.5 block">Treatment given and outcome</label><textarea value={irForm.injTreatment} onChange={e => irSetField("injTreatment", e.target.value)} rows={2} className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm" /></div>
              </div>
            </div>
          )}

          <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
            <p className="text-sm font-semibold text-slate-800">{irSectionNum.witnesses}. Witnesses</p>
            {irForm.witnesses.map(w => (
              <div key={w.id} className="grid sm:grid-cols-4 gap-2 items-start border border-slate-200 rounded-lg p-2">
                <input value={w.name} onChange={e => updateWitness(w.id, "name", e.target.value)} placeholder="Name" className="border border-slate-200 rounded-md px-2 py-1.5 text-xs" />
                <input value={w.contact} onChange={e => updateWitness(w.id, "contact", e.target.value)} placeholder="Contact" className="border border-slate-200 rounded-md px-2 py-1.5 text-xs" />
                <textarea value={w.statement} onChange={e => updateWitness(w.id, "statement", e.target.value)} placeholder="Statement" rows={1} className="border border-slate-200 rounded-md px-2 py-1.5 text-xs sm:col-span-1" />
                <button onClick={() => removeWitness(w.id)} className="text-slate-300 hover:text-red-600 justify-self-start"><X className="w-4 h-4" /></button>
              </div>
            ))}
            <button onClick={addWitness} className="text-xs font-semibold text-indigo-600 hover:text-indigo-700">+ Add witness</button>
          </div>

          <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
            <p className="text-sm font-semibold text-slate-800">{irSectionNum.action}. Immediate Action Taken &amp; Equipment Involved</p>
            <div><label className="text-xs font-medium text-slate-500 mb-1.5 block">Immediate action taken</label><VoiceTextarea value={irForm.action} onChange={e => irSetField("action", e.target.value)} rows={2} className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm" /></div>
            <div>
              <label className="text-xs font-medium text-slate-500 mb-1.5 block">Equipment / facility involved (describe and note any defects)</label>
              <VoiceTextarea value={irForm.equip} onChange={e => irSetField("equip", e.target.value)} rows={2} className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm" />
            </div>
            {irForm.equip.trim() && !irForm.equipRestocked && (
              <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">⚠ First Aid Kit restock reminder: equipment has been listed above. This stays attached until an Executive Manager confirms it's been replaced.</p>
            )}
          </div>

          <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
            <p className="text-sm font-semibold text-slate-800">{irSectionNum.reported}. Reported By</p>
            <div className="grid sm:grid-cols-3 gap-3">
              <div>
                <label className="text-xs font-medium text-slate-500 mb-1.5 block">Name *</label>
                <select value={irForm.repNameId} onChange={e => selectIrReporter(e.target.value)} className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm bg-white">
                  <option value="">Select CET...</option>
                  {[...educators].sort((a, b) => a.name.localeCompare(b.name)).map(c => <option key={c.id} value={c.id}>{cetLabel(c.name)}</option>)}
                </select>
              </div>
              <div><label className="text-xs font-medium text-slate-500 mb-1.5 block">Role *</label><input value={irForm.repRole} onChange={e => irSetField("repRole", e.target.value)} className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm" /></div>
              <div><label className="text-xs font-medium text-slate-500 mb-1.5 block">Date *</label><input type="text" inputMode="numeric" placeholder="DD/MM/YY" value={irForm.repDate} onChange={e => irSetField("repDate", rapaMaskDate(e.target.value))} className={`w-full border rounded-lg px-3 py-2 text-sm ${irForm.repDate && !rapaIsValidDate(irForm.repDate) ? "border-red-400" : "border-slate-300"}`} /></div>
            </div>
            <p className="text-xs text-slate-500">Section 9 (Office / Management Use Only) is completed by the Executive Manager in the Admin area once this report is submitted.</p>
            <div className="flex gap-2">
              <button onClick={saveIncident} className="bg-slate-900 text-white px-6 py-2.5 rounded-lg text-sm font-semibold hover:bg-slate-800">Submit Incident Report</button>
              {irEditingId && <button onClick={resetIrForm} className="px-6 py-2.5 rounded-lg text-sm font-medium text-slate-500">Cancel</button>}
            </div>
          </div>
        </div>
      )}

      {subTab === "incidents" && (
        <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <p className="text-sm font-semibold text-slate-800">Submitted Incident Reports</p>
            <input value={irSearch} onChange={e => setIrSearch(e.target.value)} placeholder="Search course or venue..." className="border border-slate-300 rounded-lg px-3 py-1.5 text-xs w-56" />
          </div>
          {irFiltered.length === 0 ? (
            <p className="text-xs text-slate-500">No incident reports submitted yet.</p>
          ) : (
            <div className="space-y-1.5">
              {irFiltered.map(i => (
                <div key={i.id} className="flex items-center justify-between gap-2 bg-slate-50 rounded-lg px-3 py-2">
                  <div>
                    <p className="text-sm font-medium text-slate-800">{i.course}{i.status === "reviewed" && <span className="text-[10px] font-bold text-emerald-600 bg-emerald-100 px-1.5 py-0.5 rounded-full ml-1.5">REVIEWED</span>}</p>
                    <p className="text-xs text-slate-500">{i.venue} · {i.incDate ? new Date(i.incDate).toLocaleDateString("en-GB") : ""} · Reported by {i.repName}</p>
                  </div>
                  <button onClick={() => openIncident(i)} className="text-xs font-semibold text-indigo-600 hover:text-indigo-700">Open</button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {subTab === "admin" && (
        <div className="space-y-4">
          {!masterAuthed ? (
            <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
              <p className="text-sm font-semibold text-slate-800">Executive Manager Access</p>
              <p className="text-xs text-slate-500">Enter a Full Admin name and PIN to review proposals, incidents, assessments, and the hazard catalogue.</p>
              <div className="grid sm:grid-cols-2 gap-2">
                <input value={masterAuthName} onChange={e => { setMasterAuthName(e.target.value); setMasterAuthError(false); }} placeholder="Admin name" className={`border rounded-lg px-3 py-2 text-sm ${masterAuthError ? "border-red-400" : "border-slate-300"}`} />
                <input type="password" inputMode="numeric" maxLength={6} value={masterAuthPin}
                  onChange={e => { setMasterAuthPin(e.target.value.replace(/\D/g, "").slice(0, 6)); setMasterAuthError(false); }}
                  onKeyDown={e => { if (e.key === "Enter") handleMasterAuth(); }} placeholder="PIN"
                  className={`border rounded-lg px-3 py-2 text-sm text-center tracking-widest ${masterAuthError ? "border-red-400" : "border-slate-300"}`} />
              </div>
              <button onClick={handleMasterAuth} className="bg-slate-900 text-white px-4 py-2 rounded-lg text-sm font-semibold hover:bg-slate-800">Unlock</button>
              {masterAuthError && (
                <p className="text-xs text-red-600">
                  {isLockedOut(adminLockouts, masterAuthName)
                    ? `Too many incorrect attempts — locked for ${lockoutRemainingMinutes(adminLockouts, masterAuthName)} more minute${lockoutRemainingMinutes(adminLockouts, masterAuthName) === 1 ? "" : "s"}.`
                    : "Incorrect admin name or PIN, or not a Full Admin."}
                </p>
              )}
            </div>
          ) : (
            <>
              <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
                <p className="text-sm font-semibold text-slate-800">Hazard Proposals ({pendingProposals.length} pending)</p>
                {pendingProposals.length === 0 ? (
                  <p className="text-xs text-slate-500">No pending proposals.</p>
                ) : pendingProposals.map(p => (
                  <div key={p.id} className="border border-amber-200 bg-amber-50 rounded-lg p-3 space-y-1.5">
                    <p className="text-sm font-semibold text-slate-800">{p.name}</p>
                    <p className="text-xs text-slate-500">Proposed by {p.proposedByName || "(unknown)"} · {p.date}</p>
                    {p.relatedHazardNote && <p className="text-xs text-slate-600">Session note: {p.relatedHazardNote}</p>}
                    <p className="text-xs text-slate-600">{p.desc}</p>
                    {(p.suggestedRating1 || p.suggestedRating2) && (
                      <div className="flex gap-1.5">
                        {p.suggestedRating1 && <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border ${rapaRatingBadgeClass(p.suggestedRating1)}`}>Suggested initial: {p.suggestedRating1}</span>}
                        {p.suggestedRating2 && <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border ${rapaRatingBadgeClass(p.suggestedRating2)}`}>Suggested residual: {p.suggestedRating2}</span>}
                      </div>
                    )}
                    <div className="flex gap-2 pt-1">
                      <button onClick={() => approveProposal(p.id, true)} className="text-xs font-semibold text-emerald-700 hover:text-emerald-800">Approve &amp; update catalogue</button>
                      <button onClick={() => approveProposal(p.id, false)} className="text-xs font-semibold text-slate-600 hover:text-slate-700">Approve (no catalogue change)</button>
                      <button onClick={() => rejectProposal(p.id)} className="text-xs font-semibold text-red-600 hover:text-red-700">Reject</button>
                    </div>
                  </div>
                ))}
              </div>

              <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
                <p className="text-sm font-semibold text-slate-800">Risk Assessments awaiting approval ({rapaAssessments.filter(raIsPending).length})</p>
                {rapaAssessments.filter(raIsPending).length === 0 ? (
                  <p className="text-xs text-slate-500">Nothing waiting.</p>
                ) : rapaAssessments.filter(raIsPending).map(a => (
                  <div key={a.id} className="flex items-center justify-between gap-2 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                    <p className="text-sm text-slate-700">{a.session} · {a.leadCetName} · {a.date ? new Date(a.date).toLocaleDateString("en-GB") : ""}</p>
                    <div className="flex gap-3 shrink-0">
                      <button onClick={() => openAssessment(a)} className="text-xs font-semibold text-indigo-600 hover:text-indigo-700">Open</button>
                      <button onClick={() => approveAssessment(a.id)} className="text-xs font-semibold text-emerald-700 hover:text-emerald-800">Approve</button>
                      <button onClick={() => returnAssessment(a.id)} className="text-xs font-semibold text-red-600 hover:text-red-700">Send back</button>
                    </div>
                  </div>
                ))}
              </div>

              <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
                <p className="text-sm font-semibold text-slate-800">Equipment Restock Reminders ({equipPendingIncidents.length})</p>
                {equipPendingIncidents.length === 0 ? (
                  <p className="text-xs text-slate-500">Nothing outstanding.</p>
                ) : equipPendingIncidents.map(i => (
                  <div key={i.id} className="flex items-center justify-between gap-2 bg-slate-50 rounded-lg px-3 py-2">
                    <div>
                      <p className="text-sm font-medium text-slate-800">{i.course} — {i.venue}</p>
                      <p className="text-xs text-slate-500">{i.equip}</p>
                    </div>
                    <button onClick={() => markEquipRestocked(i.id)} className="text-xs font-semibold text-emerald-700 hover:text-emerald-800 whitespace-nowrap">Mark Restocked</button>
                  </div>
                ))}
              </div>

              <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
                <p className="text-sm font-semibold text-slate-800">Hazard Catalogue</p>
                <p className="text-xs text-slate-500">The standard information shown to CETs when adding a hazard. This is the authoritative source — edit here to keep it current.</p>
                <div className="space-y-1.5">
                  {Object.entries(catalogue).map(([key, c]) => (
                    <div key={key} className="border border-slate-200 rounded-lg p-3">
                      {catEditingKey === key ? (
                        <div className="space-y-2">
                          <input value={catDraft.label} onChange={e => setCatDraft(prev => ({ ...prev, label: e.target.value }))} className="w-full border border-slate-300 rounded-lg px-2 py-1.5 text-sm font-semibold" />
                          <textarea value={catDraft.typical} onChange={e => setCatDraft(prev => ({ ...prev, typical: e.target.value }))} rows={2} placeholder="Typical hazards" className="w-full border border-slate-300 rounded-lg px-2 py-1.5 text-xs" />
                          <textarea value={catDraft.controls} onChange={e => setCatDraft(prev => ({ ...prev, controls: e.target.value }))} rows={2} placeholder="Controls" className="w-full border border-slate-300 rounded-lg px-2 py-1.5 text-xs" />
                          <div className="grid sm:grid-cols-2 gap-2">
                            <select value={catDraft.stdRating1 || ""} onChange={e => setCatDraft(prev => ({ ...prev, stdRating1: e.target.value || null }))} className="border border-slate-300 rounded-lg px-2 py-1.5 text-xs bg-white">
                              <option value="">No standard initial rating</option>{RAPA_RATING_NAMES.map(r => <option key={r} value={r}>{r}</option>)}
                            </select>
                            <select value={catDraft.stdRating2 || ""} onChange={e => setCatDraft(prev => ({ ...prev, stdRating2: e.target.value || null }))} className="border border-slate-300 rounded-lg px-2 py-1.5 text-xs bg-white">
                              <option value="">No standard residual rating</option>{RAPA_RATING_NAMES.map(r => <option key={r} value={r}>{r}</option>)}
                            </select>
                          </div>
                          <div className="flex gap-2">
                            <button onClick={saveCatalogueEdit} className="text-xs font-semibold text-indigo-600 hover:text-indigo-700">Save</button>
                            <button onClick={() => { setCatEditingKey(null); setCatDraft(null); }} className="text-xs text-slate-500 hover:text-slate-700">Cancel</button>
                          </div>
                        </div>
                      ) : (
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <p className="text-sm font-semibold text-slate-800">{c.label}</p>
                            <p className="text-xs text-slate-500 mt-0.5">{c.typical}</p>
                            {c.stdRating1 && (
                              <div className="flex gap-1.5 mt-1">
                                <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border ${rapaRatingBadgeClass(c.stdRating1)}`}>{c.stdRating1}</span>
                                <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border ${rapaRatingBadgeClass(c.stdRating2)}`}>{c.stdRating2}</span>
                              </div>
                            )}
                          </div>
                          <button onClick={() => startEditCatalogue(key)} className="text-xs font-semibold text-indigo-600 hover:text-indigo-700 whitespace-nowrap">Edit</button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>

              <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
                <p className="text-sm font-semibold text-slate-800">All Risk Assessments ({rapaAssessments.length})</p>
                <div className="space-y-1.5 max-h-96 overflow-y-auto">
                  {[...rapaAssessments].sort((a, b) => new Date(b.date || 0) - new Date(a.date || 0)).map(a => (
                    <div key={a.id} className="flex items-center justify-between gap-2 bg-slate-50 rounded-lg px-3 py-2">
                      <p className="text-sm text-slate-700">{a.session} · {a.leadCetName} · {a.date ? new Date(a.date).toLocaleDateString("en-GB") : ""}</p>
                      <button onClick={() => openAssessment(a)} className="text-xs font-semibold text-indigo-600 hover:text-indigo-700 whitespace-nowrap">Open</button>
                    </div>
                  ))}
                </div>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}

// CET Observation (assessment of a CET) as a printable/emailable report.
function buildCetAssessmentHtml(a, proxyLogos = false) {
  const esc = (x) => (x || "").toString().replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const nl = (x) => esc(x).replace(/\n/g, "<br/>");
  const logo = (u) => proxyLogos ? `/api/logo-proxy?url=${encodeURIComponent(u || "")}` : (u || "");
  const badgeFor = (r) => {
    const cls = r === "Strong" ? "badge-3" : r === "Developing" ? "badge-2" : r === "Needs attention" ? "badge-1" : "badge-none";
    return `<span class="badge ${cls}">${esc(r) || "—"}</span>`;
  };
  const card = (title, hint, rating, note) => `
    <div class="area-card" data-pdf-nosplit="1">
      <div class="area-head"><span class="area-name">${esc(title)}</span>${badgeFor(rating)}</div>
      ${hint ? `<p class="area-desc">${esc(hint)}</p>` : ""}
      <p class="area-notes">${nl(note) || "No notes recorded."}</p>
    </div>`;
  const grip = a.grip || {};
  const gripCards = GRIP_ITEMS.map(i => card(i.label, i.hint, (grip[i.key] || {}).rating, (grip[i.key] || {}).note)).join("");
  const soc = a.sochangeit || {};
  const socLetters = CET_SOCHANGEIT_ITEMS.map(i => `<span class="chip-slate" title="${esc(i.desc)}">${esc(i.letter)} · ${esc(i.label)}</span>`).join("");
  const isDip = ["C", "B", "A"].includes(courseLevelFor(a.courseTitle));
  const cp = a.coachingProcess || {};
  const cpCards = isDip ? CP_ITEMS.map(i => card(i.label, i.hint, (cp[i.key] || {}).rating, (cp[i.key] || {}).evidence)).join("") : "";
  const fb = a.feedback || {};
  const outcomeClass = a.outcome === "Highly Competent" ? "outcome-highly" : a.outcome === "Competent" ? "outcome-competent" : a.outcome === "Continuing Development" ? "outcome-continuing" : "outcome-neutral";
  const actions = (a.actionPlan || []).filter(r => r && (r.focus || r.action || r.support));
  const actionRows = actions.map(r => `<tr><td style="padding:6px 8px;border:1px solid #ddd;vertical-align:top;">${nl(r.focus)}</td><td style="padding:6px 8px;border:1px solid #ddd;vertical-align:top;">${nl(r.action)}</td><td style="padding:6px 8px;border:1px solid #ddd;vertical-align:top;">${nl(r.support)}</td></tr>`).join("");
  const fa = (MEMBER_FEDERATIONS.find(m => m.key === "FA") || {});
  const mfLabel = (MEMBER_FEDERATIONS.find(m => m.key === a.memberFederation) || {}).label || "Football Victoria";
  return `<html>
    <head><title>${esc(a.cetName)} - CET Observation</title>${REPORT_STYLE_TAG}</head>
    <body>
      <div class="page">
        <div class="header">
          <div class="header-icon"><img src="${logo(memberFederationLogo(a.memberFederation))}" alt="${esc(mfLabel)} logo" /></div>
          <div>
            <h1>CET Observation</h1>
            <p class="subtitle">${esc(a.cetName) || "—"}</p>
          </div>
          <span class="type-badge">${esc(a.courseTitle)}${a.courseNumber ? ` (#${esc(a.courseNumber)})` : ""}</span>
          ${a.memberFederation !== "FA" ? `<div class="header-icon"><img src="${logo(fa.logoUrl)}" alt="Football Australia logo" /></div>` : ""}
        </div>
        <div class="meta-grid">
          <div><p class="meta-label">CET observed</p><p class="meta-value">${esc(a.cetName) || "—"}</p></div>
          <div><p class="meta-label">Assessor</p><p class="meta-value">${esc(a.assessorName) || "—"}</p></div>
          <div><p class="meta-label">Date</p><p class="meta-value">${a.date ? new Date(a.date).toLocaleDateString("en-GB") : "—"}${a.time ? " · " + esc(a.time) : ""}</p></div>
          ${a.venue ? `<div><p class="meta-label">Venue</p><p class="meta-value">${esc(a.venue)}</p></div>` : ""}
        </div>
        <div class="section">
          <p class="section-title">GRIP — Coaching Conversation</p>
          <div class="areas-grid">${gripCards}</div>
        </div>
        <div class="section">
          <p class="section-title">SO CHANGE IT</p>
          <div style="margin-bottom:8px;">${socLetters}</div>
          <div class="areas-grid">${card("Referenced to coaches", "", soc.rating, soc.notes)}</div>
        </div>
        ${cpCards ? `<div class="section"><p class="section-title">Coaching Frameworks</p><div class="areas-grid">${cpCards}</div></div>` : ""}
        <div class="section">
          <p class="section-title">Feedback</p>
          <div class="two-col" data-pdf-nosplit="1">
            <div class="box box-green"><p class="box-title">WWW (What Went Well)</p><p style="margin:0;">${nl(fb.www) || "—"}</p></div>
            <div class="box box-amber"><p class="box-title">EBI (Even Better If)</p><p style="margin:0;">${nl(fb.ebi) || "—"}</p></div>
          </div>
          ${fb.general ? `<div class="box box-slate" style="margin-top:10px;"><p class="box-title">General comments</p><p style="margin:0;">${nl(fb.general)}</p></div>` : ""}
        </div>
        ${a.outcome ? `<div class="outcome-box" data-pdf-nosplit="1"><p style="font-size:11px;color:#64748b;margin:0;">Overall Outcome</p><span class="outcome-badge ${outcomeClass}">${esc(a.outcome)}</span></div>` : ""}
        ${actionRows ? `<div class="section" style="margin-top:16px;" data-pdf-nosplit="1"><p class="section-title">Action Plan</p>
          <table style="width:100%;border-collapse:collapse;font-size:12.5px;"><tr style="background:#f1f5f9;"><th style="padding:6px 8px;border:1px solid #ddd;text-align:left;">Focus area</th><th style="padding:6px 8px;border:1px solid #ddd;text-align:left;">Action / steps</th><th style="padding:6px 8px;border:1px solid #ddd;text-align:left;">Support / resources</th></tr>${actionRows}</table></div>` : ""}
        <div data-pdf-nosplit="1">
          <div class="signature-row">
            <div><p class="signature-label">Assessor</p><p class="signature-name">${esc(a.signAssessor || a.assessorName) || "—"}</p></div>
            <div><p class="signature-label">Date signed</p><p class="signature-name">${a.signDate ? new Date(a.signDate).toLocaleDateString("en-GB") : "—"}</p></div>
            <div><p class="signature-label">CET acknowledgement</p><p class="signature-name">${esc(a.signCET) || "—"}</p></div>
          </div>
          ${a.ackDiscussed ? `<p style="font-size:12px;color:#475569;margin:8px 0 0;">Feedback and action plan discussed with the CET.</p>` : ""}
        </div>
        <div class="footer-note">
          CODA was created by Craig Moore. For additional information, suggested changes or any query contact craigianmoore@gmail.com
        </div>
      </div>
    </body>
  </html>`;
}

// In-progress CET Observation is kept on this device as it's typed, so a page
// reload or an app update never loses a half-finished assessment.
const CET_DRAFT_KEY = "codaCetFormDraft";
function readCetDraft() {
  try {
    const raw = typeof window !== "undefined" ? window.localStorage.getItem(CET_DRAFT_KEY) : null;
    const d = raw ? JSON.parse(raw) : null;
    return d && d.form ? d : null;
  } catch (e) { return null; }
}

function CetAssessmentTab({ educators, saveEducators, courses, cetAssessments, saveCetAssessments, adminSettings, adminLockouts, recordAdminAttempt, openDraftId, onOpenDraftHandled }) {
  const [form, setForm] = useState(() => { const d = readCetDraft(); return d ? { ...emptyCetAssessmentForm(), ...d.form } : emptyCetAssessmentForm(); });
  const [editingId, setEditingId] = useState(() => { const d = readCetDraft(); return d ? (d.editingId || null) : null; });
  const [restoredDraft, setRestoredDraft] = useState(() => !!readCetDraft());
  useEffect(() => {
    const t = setTimeout(() => {
      try {
        const untouched = !editingId && JSON.stringify(form) === JSON.stringify(emptyCetAssessmentForm());
        if (untouched) window.localStorage.removeItem(CET_DRAFT_KEY);
        else window.localStorage.setItem(CET_DRAFT_KEY, JSON.stringify({ form, editingId, savedAt: Date.now() }));
      } catch (e) { /* storage unavailable — carry on without the safety copy */ }
    }, 500);
    return () => clearTimeout(t);
  }, [form, editingId]);
  const [historySearch, setHistorySearch] = useState("");
  const [confirmDeleteId, setConfirmDeleteId] = useState(null);
  const [savingPdfId, setSavingPdfId] = useState(null);
  async function handleSaveCetPdf(a) {
    setSavingPdfId(a.id);
    try {
      await saveHtmlAsPdf(buildCetAssessmentHtml(a, true), `${(a.cetName || "CET").replace(/[^a-z0-9]+/gi, "-")}-CET-observation-${a.date || "undated"}.pdf`);
    } catch (e) {
      alert("Couldn't generate the PDF file — try again.");
    }
    setSavingPdfId(null);
  }
  const [savedMsg, setSavedMsg] = useState("");
  const [saveError, setSaveError] = useState("");
  // Surface a failing load (the shared loader swallows errors and returns an
  // empty list, which looks exactly like "no assessments yet").
  const [loadProblem, setLoadProblem] = useState("");
  useEffect(() => {
    let alive = true;
    dataApi({ op: "get", table: "cet_assessments", ids: [] }).catch((error) => {
      if (alive) setLoadProblem(`${error.message || "unknown error"}`);
    });
    return () => { alive = false; };
  }, []);

  // Assessors and exports here are Member-Federation-scoped: a MF Admin
  // manages assessors and downloads data for their own MF only; Master
  // can do both for any MF. Reuses CODA's existing admin tiers rather
  // than a separate PIN system for this tab.
  const [showManageAssessors, setShowManageAssessors] = useState(false);
  const [assessorMfPicker, setAssessorMfPicker] = useState("");
  const [adminAuthed, setAdminAuthed] = useState(false);
  const [adminAuthMatch, setAdminAuthMatch] = useState(null);
  const [adminAuthName, setAdminAuthName] = useState("");
  const [adminAuthPin, setAdminAuthPin] = useState("");
  const [adminAuthError, setAdminAuthError] = useState(false);
  const [adminAuthFor, setAdminAuthFor] = useState(null); // "assessors" | "export"

  const iAmMaster = adminAuthed && isMasterAdmin(adminAuthMatch);
  const iAmLead = adminAuthed && (adminTier(adminAuthMatch) === "lead" || adminTier(adminAuthMatch) === "coordinator");
  const myMf = iAmLead ? (adminAuthMatch.memberFederations || [])[0] : null;

  async function handleAdminAuth() {
    if (isLockedOut(adminLockouts, adminAuthName)) {
      setAdminAuthError(true);
      return;
    }
    const { match } = await verifyAdmin(adminAuthName, adminAuthPin, "Admin tools");
    if (!match || isCourseAdmin(match)) {
      setAdminAuthError(true);
      return;
    }
    setAdminAuthed(true);
    setAdminAuthMatch(match);
    setAdminAuthError(false);
    if (adminTier(match) === "lead" || adminTier(match) === "coordinator") setAssessorMfPicker((match.memberFederations || [])[0] || "");
    setAdminAuthFor(null);
  }

  function toggleAssessor(cetId) {
    saveEducators(educators.map(c => c.id === cetId ? { ...c, isAssessor: !c.isAssessor } : c));
  }

  function requestAdminAction(purpose) {
    if (adminAuthed) return true;
    setAdminAuthFor(purpose);
    setAdminAuthName(""); setAdminAuthPin(""); setAdminAuthError(false);
    return false;
  }

  function setField(key, val) { setForm(prev => ({ ...prev, [key]: val })); }
  function setGripField(key, field, val) {
    setForm(prev => ({ ...prev, grip: { ...prev.grip, [key]: { ...prev.grip[key], [field]: val } } }));
  }
  function setCpField(key, field, val) {
    setForm(prev => ({ ...prev, coachingProcess: { ...prev.coachingProcess, [key]: { ...prev.coachingProcess[key], [field]: val } } }));
  }
  function selectCet(id) {
    const c = educators.find(e => e.id === id);
    setForm(prev => ({ ...prev, cetId: id, cetName: c ? c.name : "" }));
  }
  function selectCourse(courseId) {
    const c = courses.find(co => co.id === courseId);
    setForm(prev => ({ ...prev, courseId, courseTitle: c ? c.title : "" }));
  }
  const courseLevel = courseLevelFor(form.courseTitle);
  const isDiplomaLevel = ["C", "B", "A"].includes(courseLevel);

  function addSuggestedRows(rows) {
    setForm(prev => ({ ...prev, actionPlan: [...prev.actionPlan, ...rows.map(r => ({ focus: r.focus, action: r.action, support: r.support }))] }));
  }
  function addActionRow() {
    setForm(prev => ({ ...prev, actionPlan: [...prev.actionPlan, { focus: "", action: "", support: "" }] }));
  }
  function updateActionRow(i, field, val) {
    setForm(prev => ({ ...prev, actionPlan: prev.actionPlan.map((r, idx) => idx === i ? { ...r, [field]: val } : r) }));
  }
  function removeActionRow(i) {
    setForm(prev => ({ ...prev, actionPlan: prev.actionPlan.filter((_, idx) => idx !== i) }));
  }

  function canSubmit() {
    return !!(form.cetId && form.date && form.assessorName.trim() && form.courseId
      && GRIP_ITEMS.every(item => form.grip[item.key].rating)
      && form.sochangeit.rating
      && (!isDiplomaLevel || CP_ITEMS.every(item => form.coachingProcess[item.key].rating))
      && form.feedback.www.trim() && form.feedback.ebi.trim()
      && form.outcome);
  }

  function resetForm() {
    setForm(emptyCetAssessmentForm());
    setEditingId(null);
    setRestoredDraft(false);
    try { window.localStorage.removeItem(CET_DRAFT_KEY); } catch (e) { /* ignore */ }
  }

  async function saveRecord(status) {
    const record = { ...form, id: editingId || uid(), status, updatedAt: new Date().toISOString() };
    setSaveError("");
    try {
      if (editingId) {
        await saveCetAssessments(cetAssessments.map(a => a.id === editingId ? record : a));
      } else {
        await saveCetAssessments([...cetAssessments, record]);
      }
    } catch (e) {
      // Keep the form (and its autosaved copy) so nothing is lost.
      const detail = e ? [e.code, e.message, e.details, e.hint].filter(Boolean).join(" | ") : "";
      setSaveError(`NOT SAVED — the database rejected the save (${detail || "unknown error"}). Your entries are still on this form.`);
      return;
    }
    setSavedMsg(status === "draft" ? "Saved as draft." : "Submitted.");
    resetForm();
    setTimeout(() => setSavedMsg(""), 4000);
  }

  function startEdit(rec) {
    // Older saved records used feedback.strengths/development — fall back
    // to those if the newer www/ebi fields are empty, so historical
    // records don't appear to lose their text after this rename.
    const migratedFeedback = rec.feedback ? {
      www: rec.feedback.www || rec.feedback.strengths || "",
      ebi: rec.feedback.ebi || rec.feedback.development || "",
      general: rec.feedback.general || "",
    } : undefined;
    setForm({ ...emptyCetAssessmentForm(), ...rec, ...(migratedFeedback ? { feedback: migratedFeedback } : {}) });
    setEditingId(rec.id);
    setSavedMsg("");
  }

  // Opened from the Dashboard's Drafts panel: load that draft into the form.
  useEffect(() => {
    if (!openDraftId) return;
    const rec = cetAssessments.find(a => a.id === openDraftId);
    if (rec) startEdit(rec);
    if (onOpenDraftHandled) onOpenDraftHandled();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openDraftId]);

  function deleteRecord(id) {
    saveCetAssessments(cetAssessments.filter(a => a.id !== id));
    setConfirmDeleteId(null);
    if (editingId === id) resetForm();
  }

  const historyFiltered = [...cetAssessments]
    .filter(a => !historySearch.trim() || (a.cetName || "").toLowerCase().includes(historySearch.trim().toLowerCase()) || (a.courseTitle || "").toLowerCase().includes(historySearch.trim().toLowerCase()))
    .sort((a, b) => new Date(b.date || 0) - new Date(a.date || 0));

  function exportCsv(records, filename) {
    const rows = records.map(a => ({
      Status: a.status === "draft" ? "Draft" : "Submitted",
      Date: a.date || "", Time: a.time || "",
      CET: a.cetName || "", Assessor: a.assessorName || "",
      Course: a.courseTitle || "", Level: courseLevelFor(a.courseTitle), Venue: a.venue || "",
      Outcome: a.outcome || "",
      "WWW (What Went Well)": a.feedback?.www || a.feedback?.strengths || "", "EBI (Even Better If)": a.feedback?.ebi || a.feedback?.development || "", "General comments": a.feedback?.general || "",
      "GRIP - Goals": a.grip?.goals?.rating || "", "GRIP - Reflect/Review": a.grip?.reflect?.rating || "",
      "GRIP - Input": a.grip?.input?.rating || "", "GRIP - Plan": a.grip?.plan?.rating || "",
      "SO CHANGE IT (referenced to coaches)": a.sochangeit?.rating || "",
      "Coaching Process": a.coachingProcess?.process?.rating || "", "Session Design": a.coachingProcess?.fiveRs?.rating || "",
      "Sign-off assessor": a.signAssessor || "", "Sign-off date": a.signDate || "", "Ack discussed": a.ackDiscussed ? "Yes" : "No",
    }));
    downloadGenericCsv(rows, filename);
  }

  const rateOptions3 = ["Referenced and applied effectively", "Partially evidenced", "Not evidenced"];

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div>
          <h2 className="text-xl font-bold text-slate-900">CET Observation</h2>
          <p className="text-sm text-slate-500">A CET's coaching-conversation and session-design practice, assessed against GRIP, SO CHANGE IT, and Coaching Frameworks.</p>
        </div>
        <button onClick={() => { if (!requestAdminAction("assessors")) return; setShowManageAssessors(s => !s); }}
          className="flex items-center gap-1.5 text-sm font-semibold text-slate-700 border border-slate-300 px-3 py-2 rounded-lg hover:bg-slate-100 whitespace-nowrap">
          <Settings className="w-4 h-4" /> Manage Assessors
        </button>
        <button onClick={() => { const el = document.getElementById("cet-history"); if (el) el.scrollIntoView({ behavior: "smooth", block: "start" }); }}
          className="flex items-center gap-1.5 text-sm font-semibold text-indigo-700 border border-indigo-200 px-3 py-2 rounded-lg hover:bg-indigo-50 whitespace-nowrap">
          <FileText className="w-4 h-4" /> History &amp; search ({cetAssessments.length})
        </button>
      </div>

      {restoredDraft && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 flex items-center gap-3 flex-wrap">
          <p className="text-xs text-amber-800 flex-1">Restored your unsaved CET Observation from this device. Save &amp; Return or Save &amp; Submit to keep it.</p>
          <button onClick={resetForm} className="text-xs font-semibold text-amber-800 underline">Discard &amp; start fresh</button>
          <button onClick={() => setRestoredDraft(false)} className="text-xs text-amber-700">Dismiss</button>
        </div>
      )}

      {adminAuthFor === "assessors" && (
        <div className="rounded-lg border border-indigo-200 bg-indigo-50 p-3 space-y-2">
          <p className="text-xs text-indigo-700">Managing assessors needs an MF Admin (TD/CEM), MF Coordinator, or Full Admin name and PIN. An MF Admin (TD/CEM) or MF Coordinator manages assessors for their own Member Federation only.</p>
          <div className="grid sm:grid-cols-2 gap-2">
            <input value={adminAuthName} onChange={e => { setAdminAuthName(e.target.value); setAdminAuthError(false); }} placeholder="Admin name"
              className={`border rounded-lg px-3 py-2 text-sm ${adminAuthError ? "border-red-400" : "border-indigo-300"}`} />
            <input type="password" inputMode="numeric" maxLength={6} value={adminAuthPin}
              onChange={e => { setAdminAuthPin(e.target.value.replace(/\D/g, "").slice(0, 6)); setAdminAuthError(false); }}
              onKeyDown={e => { if (e.key === "Enter") { handleAdminAuth(); setShowManageAssessors(true); } }} placeholder="PIN"
              className={`border rounded-lg px-3 py-2 text-sm text-center tracking-widest ${adminAuthError ? "border-red-400" : "border-indigo-300"}`} />
          </div>
          <div className="flex gap-2">
            <button onClick={() => { handleAdminAuth(); setShowManageAssessors(true); }} className="text-xs font-semibold text-indigo-600 hover:text-indigo-700">Unlock</button>
            <button onClick={() => setAdminAuthFor(null)} className="text-xs text-slate-500 hover:text-slate-700">Cancel</button>
          </div>
          {adminAuthError && (
            <p className="text-xs text-red-600">
              {isLockedOut(adminLockouts, adminAuthName)
                ? `Too many incorrect attempts — locked for ${lockoutRemainingMinutes(adminLockouts, adminAuthName)} more minute${lockoutRemainingMinutes(adminLockouts, adminAuthName) === 1 ? "" : "s"}.`
                : "Incorrect admin name or PIN, or a Course Admin (needs Lead, Coordinator, or Master)."}
            </p>
          )}
        </div>
      )}

      {showManageAssessors && adminAuthed && (
        <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
          <p className="text-sm font-semibold text-slate-800">Manage Assessors</p>
          {iAmMaster ? (
            <div>
              <label className="text-xs font-medium text-slate-500 mb-1.5 block">Member Federation</label>
              <select value={assessorMfPicker} onChange={e => setAssessorMfPicker(e.target.value)} className="w-full sm:w-64 border border-slate-300 rounded-lg px-3 py-2 text-sm bg-white">
                <option value="">Select a Member Federation...</option>
                {MEMBER_FEDERATIONS.map(mf => <option key={mf.key} value={mf.key}>{mf.label}</option>)}
              </select>
            </div>
          ) : (
            <p className="text-xs text-slate-500">Scoped to your own Member Federation: {(MEMBER_FEDERATIONS.find(m => m.key === myMf) || {}).label || myMf}.</p>
          )}
          {(iAmMaster ? assessorMfPicker : myMf) ? (() => {
            const mfKey = iAmMaster ? assessorMfPicker : myMf;
            const cetsInMf = [...educators].filter(c => (c.memberFederations || []).includes(mfKey)).sort((a, b) => a.name.localeCompare(b.name));
            if (cetsInMf.length === 0) return <p className="text-xs text-slate-500">No CETs tagged to this federation yet — assign a Member Federation to CETs in Logistics first.</p>;
            return (
              <div className="space-y-1.5">
                {cetsInMf.map(c => (
                  <label key={c.id} className="flex items-center justify-between gap-2 bg-slate-50 rounded-lg px-3 py-2 cursor-pointer">
                    <span className="text-sm text-slate-700">{c.name}</span>
                    <span className="flex items-center gap-1.5 text-xs font-medium text-slate-500">
                      {c.isAssessor ? "Assessor" : "Not an assessor"}
                      <input type="checkbox" checked={!!c.isAssessor} onChange={() => toggleAssessor(c.id)} className="rounded border-slate-300" />
                    </span>
                  </label>
                ))}
              </div>
            );
          })() : null}
        </div>
      )}

      {loadProblem && <p className="text-sm font-semibold text-red-800 bg-red-50 border border-red-300 rounded-lg px-3 py-2">CET Observations can't be read from the database ({loadProblem}). Saved assessments won't appear and new ones may not save.</p>}
      {savedMsg && <p className="text-sm font-medium text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">{savedMsg}</p>}
      {editingId && (
        <div className="flex items-center justify-between gap-2 bg-indigo-50 border border-indigo-200 rounded-lg px-3 py-2">
          <p className="text-xs text-indigo-700">Editing an existing {form.status === "draft" ? "draft" : "submitted"} assessment.</p>
          <button onClick={resetForm} className="text-xs font-semibold text-indigo-600 hover:text-indigo-700 whitespace-nowrap">Cancel, start new</button>
        </div>
      )}

      <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
        <p className="text-xs font-bold uppercase tracking-wide text-white bg-indigo-600 px-4 py-2.5">Observation Details</p>
        <div className="p-4 space-y-3">
        <div className="grid sm:grid-cols-4 gap-3">
          <div>
            <label className="text-xs font-medium text-slate-500 mb-1.5 block">CET being observed</label>
            <select value={form.cetId} onChange={e => selectCet(e.target.value)} className="w-full border border-slate-300 rounded-lg px-3 py-2.5 text-sm bg-white">
              <option value="">Select CET...</option>
              {[...educators].sort((a, b) => a.name.localeCompare(b.name)).map(c => <option key={c.id} value={c.id}>{cetLabel(c.name)}</option>)}
            </select>
          </div>
          <div>
            <label className="text-xs font-medium text-slate-500 mb-1.5 block">Date</label>
            <input type="date" value={form.date} onChange={e => setField("date", e.target.value)} className="w-full border border-slate-300 rounded-lg px-3 py-2.5 text-sm" />
          </div>
          <div>
            <label className="text-xs font-medium text-slate-500 mb-1.5 block">Time</label>
            <input type="time" value={form.time} onChange={e => setField("time", e.target.value)} className="w-full border border-slate-300 rounded-lg px-3 py-2.5 text-sm" />
          </div>
          <div>
            <label className="text-xs font-medium text-slate-500 mb-1.5 block">Assessor</label>
            <select value={form.assessorName} onChange={e => setField("assessorName", e.target.value)} className="w-full border border-slate-300 rounded-lg px-3 py-2.5 text-sm bg-white">
              <option value="">Select assessor...</option>
              {[...educators].filter(c => c.isAssessor).sort((a, b) => a.name.localeCompare(b.name)).map(c => <option key={c.id} value={c.name}>{cetLabel(c.name)}</option>)}
            </select>
          </div>
        </div>
        <div className="grid sm:grid-cols-2 gap-3">
          <div>
            <label className="text-xs font-medium text-slate-500 mb-1.5 block">Course observed</label>
            <select value={form.courseId} onChange={e => selectCourse(e.target.value)} className="w-full border border-slate-300 rounded-lg px-3 py-2.5 text-sm bg-white">
              <option value="">Select course...</option>
              {[
                { label: "Foundation & MiniRoos", match: t => /miniroo/i.test(t) || ["FoF", "FoFu", "FoGK"].includes(courseLevelFor(t)) },
                { label: "C Diploma", match: t => courseLevelFor(t) === "C" },
                { label: "B Diploma", match: t => courseLevelFor(t) === "B" },
                { label: "A Diploma", match: t => courseLevelFor(t) === "A" },
                { label: "Other", match: () => true },
              ].reduce((acc, g) => {
                const list = acc.left.filter(c => g.match(c.title || "")).sort((a, b) => (a.title || "").localeCompare(b.title || ""));
                acc.left = acc.left.filter(c => !list.includes(c));
                if (list.length) acc.out.push(
                  <optgroup key={g.label} label={g.label}>{list.map(c => <option key={c.id} value={c.id}>{c.title}</option>)}</optgroup>
                );
                return acc;
              }, { left: courses, out: [] }).out}
            </select>
            {form.courseTitle && <span className="inline-block mt-1 text-xs font-semibold px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-700">{courseLevel === "Other" ? "Non-diploma" : courseLevel === "C" || courseLevel === "B" || courseLevel === "A" ? `${courseLevel} Diploma` : courseLevel}</span>}
          </div>
          <div>
            <label className="text-xs font-medium text-slate-500 mb-1.5 block">Venue / location (optional)</label>
            <input value={form.venue} onChange={e => setField("venue", e.target.value)} placeholder="e.g. La Trobe University, Bundoora"
              className="w-full border border-slate-300 rounded-lg px-3 py-2.5 text-sm" />
          </div>
          <div>
            <label className="text-xs font-medium text-slate-500 mb-1.5 block">Member Federation</label>
            <select value={form.memberFederation} onChange={e => setField("memberFederation", e.target.value)} className="w-full border border-slate-300 rounded-lg px-3 py-2.5 text-sm bg-white">
              {MEMBER_FEDERATIONS.map(mf => <option key={mf.key} value={mf.key}>{mf.label}</option>)}
            </select>
          </div>
        </div>
        </div>
      </div>

      <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
        <div>
          <p className="text-sm font-semibold text-slate-800">GRIP — Coaching Conversation</p>
          <p className="text-xs text-slate-500">Rate how effectively the CET used GRIP to structure feedback/coaching conversations with coaches.</p>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          {GRIP_ITEMS.map(item => (
            <img key={item.key} src={item.img} alt={item.label} className="w-full rounded-lg" />
          ))}
        </div>
        <div className="space-y-3">
          {GRIP_ITEMS.map(item => (
            <div key={item.key} className="border-b border-slate-100 pb-3 last:border-b-0 last:pb-0">
              <p className="text-sm font-semibold text-slate-700">{item.label}</p>
              <p className="text-xs text-slate-500 mb-1.5">{item.hint}</p>
              <div className="flex gap-2 flex-wrap mb-1.5">
                {["Strong", "Developing", "Needs attention"].map(opt => (
                  <button key={opt} type="button" onClick={() => setGripField(item.key, "rating", opt)}
                    className={`text-xs font-semibold px-3 py-1.5 rounded-full border ${
                      form.grip[item.key].rating === opt
                        ? opt === "Strong" ? "bg-emerald-100 text-emerald-700 border-emerald-300"
                        : opt === "Needs attention" ? "bg-red-100 text-red-700 border-red-300"
                        : "bg-amber-100 text-amber-700 border-amber-300"
                        : "bg-white text-slate-500 border-slate-200"
                    }`}>{opt}</button>
                ))}
              </div>
              <VoiceTextarea value={form.grip[item.key].note} onChange={e => setGripField(item.key, "note", e.target.value)} placeholder="Evidence..." rows={3}
                className="w-full border border-slate-200 rounded-md px-2.5 py-1.5 text-xs" />
            </div>
          ))}
        </div>
      </div>

      <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
        <p className="text-sm font-semibold text-slate-800">SO CHANGE IT</p>
        <div className="grid sm:grid-cols-5 gap-2">
          {CET_SOCHANGEIT_ITEMS.map(item => (
            <div key={item.letter} className="border border-slate-200 rounded-lg p-2">
              <span className="inline-flex items-center justify-center w-5 h-5 rounded bg-indigo-600 text-white text-xs font-bold mr-1">{item.letter}</span>
              <span className="text-xs font-semibold">{item.label}</span>
              <p className="text-[10px] text-slate-500 mt-1">{item.desc}</p>
            </div>
          ))}
        </div>
        <div>
          <p className="text-xs font-medium text-slate-500 mb-1.5">Referenced to coaches</p>
          <div className="flex gap-2 flex-wrap mb-1.5">
            {rateOptions3.map(opt => (
              <button key={opt} type="button" onClick={() => setForm(prev => ({ ...prev, sochangeit: { ...prev.sochangeit, rating: opt } }))}
                className={`text-xs font-semibold px-3 py-1.5 rounded-full border ${form.sochangeit.rating === opt ? "bg-indigo-100 text-indigo-700 border-indigo-300" : "bg-white text-slate-500 border-slate-200"}`}>{opt}</button>
            ))}
          </div>
          <VoiceTextarea value={form.sochangeit.notes} onChange={e => setForm(prev => ({ ...prev, sochangeit: { ...prev.sochangeit, notes: e.target.value } }))} placeholder="Notes..." rows={3}
            className="w-full border border-slate-200 rounded-md px-2.5 py-1.5 text-xs" />
        </div>
      </div>

      {isDiplomaLevel ? (
        <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
          <p className="text-sm font-semibold text-slate-800">Coaching Frameworks</p>
          <div className="space-y-3">
            {CP_ITEMS.map(item => (
              <div key={item.key} className="border-b border-slate-100 pb-3 last:border-b-0 last:pb-0">
                <p className="text-sm font-semibold text-slate-700">{item.label}</p>
                <p className="text-xs text-slate-500 mb-1.5">{item.hint}</p>
                <div className="flex gap-2 flex-wrap mb-1.5">
                  {rateOptions3.map(opt => (
                    <button key={opt} type="button" onClick={() => setCpField(item.key, "rating", opt)}
                      className={`text-xs font-semibold px-3 py-1.5 rounded-full border ${form.coachingProcess[item.key].rating === opt ? "bg-indigo-100 text-indigo-700 border-indigo-300" : "bg-white text-slate-500 border-slate-200"}`}>{opt}</button>
                  ))}
                </div>
                <VoiceTextarea value={form.coachingProcess[item.key].evidence} onChange={e => setCpField(item.key, "evidence", e.target.value)} placeholder="Evidence..." rows={3}
                  className="w-full border border-slate-200 rounded-md px-2.5 py-1.5 text-xs" />
              </div>
            ))}
          </div>
        </div>
      ) : form.courseId ? (
        <div className="bg-slate-50 rounded-xl border border-slate-200 p-4">
          <p className="text-xs text-slate-500">This course isn't tagged as Diploma-level (C, B, A), so Coaching Frameworks ratings aren't required here.</p>
        </div>
      ) : null}

      <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
        <p className="text-sm font-semibold text-slate-800">Feedback</p>
        <div className="grid sm:grid-cols-2 gap-3">
          <div>
            <label className="text-xs font-medium text-slate-500 mb-1.5 block">WWW (What Went Well)</label>
            <VoiceTextarea value={form.feedback.www} onChange={e => setForm(prev => ({ ...prev, feedback: { ...prev.feedback, www: e.target.value } }))}
              className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm" rows={2} />
          </div>
          <div>
            <label className="text-xs font-medium text-slate-500 mb-1.5 block">EBI (Even Better If)</label>
            <VoiceTextarea value={form.feedback.ebi} onChange={e => setForm(prev => ({ ...prev, feedback: { ...prev.feedback, ebi: e.target.value } }))}
              className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm" rows={2} />
          </div>
        </div>
        <div>
          <label className="text-xs font-medium text-slate-500 mb-1.5 block">General comments (optional)</label>
          <VoiceTextarea value={form.feedback.general} onChange={e => setForm(prev => ({ ...prev, feedback: { ...prev.feedback, general: e.target.value } }))}
            className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm" rows={2} />
        </div>
      </div>

      <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
        <p className="text-sm font-semibold text-slate-800">Overall Outcome</p>
        <div className="flex gap-2 flex-wrap">
          {["Highly Competent", "Competent", "Continuing Development", "Requires Development"].map(opt => (
            <button key={opt} type="button" onClick={() => setField("outcome", opt)}
              className={`flex-1 min-w-[140px] text-center text-sm font-bold px-3 py-2.5 rounded-lg border-2 ${form.outcome === opt ? "border-indigo-500 bg-indigo-50 text-indigo-700" : "border-slate-200 text-slate-500"}`}>{opt}</button>
          ))}
        </div>
      </div>

      <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
        <p className="text-sm font-semibold text-slate-800">Action Plan</p>
        {(() => {
          const have = new Set((form.actionPlan || []).map(r => (r.focus || "").trim().toLowerCase()));
          const sugg = suggestActionRows(form).filter(x => !have.has(x.focus.toLowerCase()));
          if (!sugg.length) return null;
          return (
            <div className="rounded-lg border border-indigo-200 bg-indigo-50/50 p-3 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-semibold text-indigo-800">Suggested from this observation</p>
                {sugg.length > 1 && <button type="button" onClick={() => addSuggestedRows(sugg)} className="text-xs font-semibold text-indigo-700 hover:text-indigo-800">Add all</button>}
              </div>
              {sugg.map(x => (
                <div key={x.focus} className="flex items-start gap-2 bg-white border border-slate-200 rounded-md p-2">
                  <div className="flex-1 min-w-0">
                    <p className="text-xs font-semibold text-slate-800">{x.focus}{x.rating && <span className={`ml-1.5 text-[10px] font-semibold ${x.rating === "Needs attention" ? "text-red-600" : "text-amber-600"}`}>{x.rating}</span>}</p>
                    <p className="text-xs text-slate-600 whitespace-pre-wrap">{x.action}</p>
                    {x.evidence && <p className="text-[11px] text-slate-400 italic mt-0.5">Your note: {x.evidence.length > 120 ? x.evidence.slice(0, 117) + "…" : x.evidence}</p>}
                  </div>
                  <button type="button" onClick={() => addSuggestedRows([x])} className="text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 px-2.5 py-1 rounded-md shrink-0">+ Add</button>
                </div>
              ))}
              <p className="text-[11px] text-slate-500">Added rows can be edited below and are included in the saved PDF.</p>
            </div>
          );
        })()}
        {form.actionPlan.length > 0 && (
          <div className="space-y-2">
            {form.actionPlan.map((row, i) => (
              <div key={i} className="grid sm:grid-cols-3 gap-2 items-start border border-slate-200 rounded-lg p-2">
                <textarea value={row.focus} onChange={e => updateActionRow(i, "focus", e.target.value)} placeholder="Focus area" rows={1} className="border border-slate-200 rounded-md px-2 py-1.5 text-xs" />
                <textarea value={row.action} onChange={e => updateActionRow(i, "action", e.target.value)} placeholder="Action / steps" rows={1} className="border border-slate-200 rounded-md px-2 py-1.5 text-xs" />
                <div className="flex gap-1.5 items-start">
                  <textarea value={row.support} onChange={e => updateActionRow(i, "support", e.target.value)} placeholder="Support / resources" rows={1} className="flex-1 border border-slate-200 rounded-md px-2 py-1.5 text-xs" />
                  <button type="button" onClick={() => removeActionRow(i)} className="text-slate-300 hover:text-red-600 shrink-0"><X className="w-4 h-4" /></button>
                </div>
              </div>
            ))}
          </div>
        )}
        <button type="button" onClick={addActionRow} className="text-xs font-semibold text-indigo-600 hover:text-indigo-700">+ Add row</button>
      </div>

      <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
        <p className="text-sm font-semibold text-slate-800">Sign-off</p>
        <div className="grid sm:grid-cols-3 gap-3">
          <div>
            <label className="text-xs font-medium text-slate-500 mb-1.5 block">Assessor name</label>
            <input value={form.signAssessor} onChange={e => setField("signAssessor", e.target.value)} className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm" />
          </div>
          <div>
            <label className="text-xs font-medium text-slate-500 mb-1.5 block">Date signed</label>
            <input type="date" value={form.signDate} onChange={e => setField("signDate", e.target.value)} className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm" />
          </div>
          <div>
            <label className="text-xs font-medium text-slate-500 mb-1.5 block">CET acknowledgement (optional)</label>
            <input value={form.signCET} onChange={e => setField("signCET", e.target.value)} placeholder="CET name" className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm" />
          </div>
        </div>
        <label className="flex items-center gap-2 text-sm text-slate-700 cursor-pointer">
          <input type="checkbox" checked={form.ackDiscussed} onChange={() => setField("ackDiscussed", !form.ackDiscussed)} className="rounded border-slate-300" />
          Feedback and action plan discussed with the CET
        </label>
      </div>

      <div className="text-center py-2">
        <div className="flex items-center justify-center gap-3 flex-wrap">
          <button type="button" onClick={() => saveRecord("draft")} className="bg-white border border-slate-300 text-slate-700 px-6 py-3 rounded-lg text-sm font-semibold hover:bg-slate-50">
            Save &amp; Return
          </button>
          <button type="button" onClick={() => saveRecord("submitted")} disabled={!canSubmit()}
            className="bg-indigo-600 text-white px-6 py-3 rounded-lg text-sm font-semibold hover:bg-indigo-700 disabled:bg-slate-300">
            Save &amp; Submit
          </button>
        </div>
        {saveError && <p className="text-sm font-semibold text-red-800 bg-red-50 border border-red-300 rounded-lg px-3 py-2 mt-3 text-left break-words">{saveError}</p>}
        <p className="text-xs text-slate-500 mt-2">Save &amp; Return keeps this as a draft — nothing needs to be complete yet. Save &amp; Submit finalises it and starts a fresh form.</p>
      </div>

      <div id="cet-history" className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <p className="text-sm font-semibold text-slate-800">History ({cetAssessments.length})</p>
          <div className="flex items-center gap-2 flex-wrap">
            <input value={historySearch} onChange={e => setHistorySearch(e.target.value)} placeholder="Search CET or course..."
              className="border border-slate-300 rounded-lg px-3 py-1.5 text-xs w-56" />
            <button onClick={() => {
                if (!requestAdminAction("export")) return;
                const scoped = iAmMaster ? cetAssessments : cetAssessments.filter(a => a.memberFederation === myMf);
                exportCsv(scoped, "CET_Assessments_all.csv");
              }} disabled={cetAssessments.length === 0}
              className="flex items-center gap-1 text-xs font-semibold text-slate-600 border border-slate-300 px-2.5 py-1.5 rounded-lg hover:bg-slate-100 disabled:opacity-40 whitespace-nowrap">
              <FileText className="w-3.5 h-3.5" /> Export {adminAuthed && !iAmMaster ? "My MF" : "All"} (CSV)
            </button>
            {historySearch.trim() && (
              <button onClick={() => {
                  if (!requestAdminAction("export")) return;
                  const scoped = iAmMaster ? historyFiltered : historyFiltered.filter(a => a.memberFederation === myMf);
                  exportCsv(scoped, "CET_Assessments_list.csv");
                }} disabled={historyFiltered.length === 0}
                className="flex items-center gap-1 text-xs font-semibold text-slate-600 border border-slate-300 px-2.5 py-1.5 rounded-lg hover:bg-slate-100 disabled:opacity-40 whitespace-nowrap">
                <FileText className="w-3.5 h-3.5" /> Export Filtered (CSV)
              </button>
            )}
          </div>
        </div>
        {adminAuthFor === "export" && (
          <div className="rounded-lg border border-indigo-200 bg-indigo-50 p-3 space-y-2">
            <p className="text-xs text-indigo-700">Exporting needs an MF Admin (TD/CEM), MF Coordinator, or Full Admin name and PIN. An MF Admin (TD/CEM) or MF Coordinator's export is limited to their own Member Federation.</p>
            <div className="grid sm:grid-cols-2 gap-2">
              <input value={adminAuthName} onChange={e => { setAdminAuthName(e.target.value); setAdminAuthError(false); }} placeholder="Admin name"
                className={`border rounded-lg px-3 py-2 text-sm ${adminAuthError ? "border-red-400" : "border-indigo-300"}`} />
              <input type="password" inputMode="numeric" maxLength={6} value={adminAuthPin}
                onChange={e => { setAdminAuthPin(e.target.value.replace(/\D/g, "").slice(0, 6)); setAdminAuthError(false); }}
                onKeyDown={e => { if (e.key === "Enter") handleAdminAuth(); }} placeholder="PIN"
                className={`border rounded-lg px-3 py-2 text-sm text-center tracking-widest ${adminAuthError ? "border-red-400" : "border-indigo-300"}`} />
            </div>
            <div className="flex gap-2">
              <button onClick={handleAdminAuth} className="text-xs font-semibold text-indigo-600 hover:text-indigo-700">Unlock</button>
              <button onClick={() => setAdminAuthFor(null)} className="text-xs text-slate-500 hover:text-slate-700">Cancel</button>
            </div>
            {adminAuthError && (
              <p className="text-xs text-red-600">
                {isLockedOut(adminLockouts, adminAuthName)
                  ? `Too many incorrect attempts — locked for ${lockoutRemainingMinutes(adminLockouts, adminAuthName)} more minute${lockoutRemainingMinutes(adminLockouts, adminAuthName) === 1 ? "" : "s"}.`
                  : "Incorrect admin name or PIN, or a Course Admin (needs Lead, Coordinator, or Master)."}
              </p>
            )}
          </div>
        )}
        {historyFiltered.length === 0 ? (
          <p className="text-xs text-slate-500">No assessments yet.</p>
        ) : (
          <div className="space-y-1.5">
            {historyFiltered.map(a => (
              <div key={a.id} className={`flex items-center justify-between gap-2 rounded-lg px-3 py-2 ${a.status === "draft" ? "bg-sky-100 border border-sky-200" : "bg-slate-50"}`}>
                <div>
                  <p className="text-sm font-medium text-slate-800">
                    {a.cetName || "(no CET)"}
                    {a.status === "draft" && <span className="text-[10px] font-bold text-sky-800 bg-sky-200 px-1.5 py-0.5 rounded-full ml-1.5">DRAFT</span>}
                  </p>
                  <p className="text-xs text-slate-500">{a.courseTitle}{a.date ? ` · ${new Date(a.date).toLocaleDateString("en-GB")}` : ""}{a.outcome ? ` · ${a.outcome}` : ""}</p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {a.status !== "draft" && (
                  <button onClick={() => handleSaveCetPdf(a)} disabled={savingPdfId === a.id}
                    className="flex items-center gap-1 text-xs font-semibold text-emerald-700 hover:text-emerald-800 disabled:opacity-50"><FileText className="w-3.5 h-3.5" /> {savingPdfId === a.id ? "Saving..." : "PDF"}</button>
                  )}
                  <button onClick={() => startEdit(a)} className="text-xs font-semibold text-indigo-600 hover:text-indigo-700">Open</button>
                  <button onClick={() => setConfirmDeleteId(a.id)} className="text-slate-300 hover:text-red-600"><Trash2 className="w-3.5 h-3.5" /></button>
                </div>
              </div>
            ))}
          </div>
        )}
        {confirmDeleteId && (
          <div className="rounded-lg border border-red-200 bg-red-50 p-2.5 flex items-center gap-2">
            <p className="text-xs text-red-700 flex-1">Delete this assessment? It's recoverable from the Bin for 30 days.</p>
            <button onClick={() => deleteRecord(confirmDeleteId)} className="text-xs font-semibold text-red-700 hover:text-red-800 whitespace-nowrap">Delete</button>
            <button onClick={() => setConfirmDeleteId(null)} className="text-xs text-slate-500 hover:text-slate-700 whitespace-nowrap">Cancel</button>
          </div>
        )}
      </div>
    </div>
  );
}

function CompletedTasksTab({ coaches, courses, saveCoaches, completedTasks, saveCompletedTasks, onBulkDelete, observations, onViewReport, onEditDraft, closedCourseNumbers, saveClosedCourseNumbers, closedCourseBlocks, saveClosedCourseBlocks, newLabelCourses, saveNewLabelCourses, adminSettings, adminLockouts, recordAdminAttempt, jumpTaskRef, onJumpHandledCb, session }) {
  // Duplicate detection & merge for Completed Tasks — a different problem
  // from duplicate coach/CET profiles: this catches the same person, same
  // course, showing up as TWO separate attendance/checklist records (from
  // importing the same roster more than once). Grouped by coach name +
  // course number; a merge takes the higher attendance/online-modules %
  // and unions every completed checklist item across the duplicates,
  // since each is a partial capture of real, additive progress — not one
  // "more correct" record to keep and one to throw away.
  const [showDupTasks, setShowDupTasks] = useState(false);
  const [dupTaskAuthName, setDupTaskAuthName] = useState("");
  const [dupTaskAuthPin, setDupTaskAuthPin] = useState("");
  const [dupTaskAuthed, setDupTaskAuthed] = useState(false);
  const [dupTaskAuthError, setDupTaskAuthError] = useState(false);
  const [dupTaskScopeError, setDupTaskScopeError] = useState("");
  const [mergingTaskKey, setMergingTaskKey] = useState(null);
  const [dupTaskResultMsg, setDupTaskResultMsg] = useState("");

  const duplicateTaskGroups = (() => {
    const byKey = {};
    completedTasks.forEach(t => {
      const nameKey = (t.coachName || "").trim().toLowerCase();
      const courseKey = cnKey(t.courseNumber);
      if (!nameKey || !courseKey) return;
      const key = `${nameKey}__${courseKey}`;
      if (!byKey[key]) byKey[key] = [];
      byKey[key].push(t);
    });
    return Object.values(byKey).filter(g => g.length > 1).sort((a, b) => a[0].coachName.localeCompare(b[0].coachName));
  })();

  async function handleDupTaskAuth() {
    if (isLockedOut(adminLockouts, dupTaskAuthName)) {
      setDupTaskAuthError(true);
      return;
    }
    const { match } = await verifyAdmin(dupTaskAuthName, dupTaskAuthPin, "Duplicate task");
    if (!match) {
      setDupTaskAuthError(true);
      return;
    }
    if (!isMasterAdmin(match)) {
      setDupTaskAuthError(false);
      setDupTaskScopeError("Only a Full Admin can merge Coaches Progress records — they aren't tagged to a Member Federation.");
      return;
    }
    setDupTaskAuthed(true);
    setDupTaskAuthError(false);
    setDupTaskScopeError("");
  }

  async function mergeTaskGroup(group) {
    const groupKey = group.map(t => t.id).join(",");
    setMergingTaskKey(groupKey);
    setDupTaskResultMsg("");
    try {
      const sorted = [...group].sort((a, b) => (b.attendancePercent || 0) - (a.attendancePercent || 0));
      const canonical = sorted[0];
      const others = sorted.slice(1);
      const all = [canonical, ...others];
      const duplicateIds = new Set(others.map(t => t.id));

      const sessionPlansDone = {};
      const sessionPlansOutcomes = {};
      all.forEach(t => {
        Object.entries(t.sessionPlansDone || {}).forEach(([k, v]) => { if (v) sessionPlansDone[k] = true; });
        Object.entries(t.sessionPlansOutcomes || {}).forEach(([k, v]) => { if (v && !sessionPlansOutcomes[k]) sessionPlansOutcomes[k] = v; });
      });

      const merged = {
        ...canonical,
        attendancePercent: Math.max(...all.map(t => t.attendancePercent || 0)),
        onlineModulesPercent: Math.max(...all.map(t => t.onlineModulesPercent || 0)),
        formativeAssessmentDone: all.some(t => t.formativeAssessmentDone),
        checkpoint: all.map(t => (t.checkpoint || "").trim()).find(Boolean) || "",
        videoLink: all.map(t => (t.videoLink || "").trim()).find(Boolean) || "",
        team: all.map(t => (t.team || "").trim()).find(Boolean) || "",
        cet: all.map(t => (t.cet || "").trim()).find(Boolean) || "",
        goalscoringPresentationDone: all.some(t => t.goalscoringPresentationDone),
        gamePlanDone: all.some(t => t.gamePlanDone),
        analysisSessionPlanDone: all.some(t => t.analysisSessionPlanDone),
        annualPlanDone: all.some(t => t.annualPlanDone),
        coachingSession25MinDone: all.some(t => t.coachingSession25MinDone),
        assessmentObservationDone: all.some(t => t.assessmentObservationDone),
        assessmentObsBlocks: all.reduce((m, t) => { Object.keys(t.assessmentObsBlocks || {}).forEach(b => { if (t.assessmentObsBlocks[b]) m[b] = true; }); return m; }, {}),
        sixWeekCycleDone: all.some(t => t.sixWeekCycleDone),
        fcDetailsDone: all.some(t => t.fcDetailsDone),
        practicalSessionDone: all.some(t => t.practicalSessionDone),
        practicalSessionOutcome: all.map(t => t.practicalSessionOutcome).find(Boolean) || "",
        sessionPlansDone, sessionPlansOutcomes,
        updatedAt: new Date().toISOString(),
      };

      // Sheet-driven custom items: if any record in the group is sheet-driven
      // the merged record is too. Items are united by label and a tick on any
      // copy wins. A legacy copy's ticked fixed items (Game Plan etc.) come
      // across as custom items so no tick is lost in a mixed merge.
      if (all.some(t => t.sheetDriven)) {
        let items = [];
        const LEGACY_FIXED = [
          ["Goalscoring Presentation", "goalscoringPresentationDone"], ["Game Plan", "gamePlanDone"],
          ["Analysis Session Plan", "analysisSessionPlanDone"], ["Annual (Yearly) Plan", "annualPlanDone"],
          ["25 Min Coaching Session (Candidate Folder, Block 2→3)", "coachingSession25MinDone"],
          ["6WC (6 Week Cycle)", "sixWeekCycleDone"], ["with FC (football conditioning) details", "fcDetailsDone"],
        ];
        all.forEach(t => {
          const own = t.sheetDriven
            ? (t.customItems || [])
            : LEGACY_FIXED.filter(([, k]) => t[k]).map(([label]) => ({ label, done: true }));
          items = mergeCustomItems(items, own);
        });
        merged.sheetDriven = true;
        merged.customItems = items;
      }

      const nextTasks = completedTasks.filter(t => !duplicateIds.has(t.id)).map(t => t.id === canonical.id ? merged : t);
      await saveCompletedTasks(nextTasks);
      setDupTaskResultMsg(`Merged ${group.length} records for "${canonical.coachName}" on course #${canonical.courseNumber} into one.`);
    } catch (e) {
      setDupTaskResultMsg("Something went wrong merging that group — nothing was changed. Try again.");
    }
    setMergingTaskKey(null);
  }

  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [form, setForm] = useState(emptyCompletedTaskForm());
  const [coachSearchQuery, setCoachSearchQuery] = useState("");
  const [coachDropdownOpen, setCoachDropdownOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [incompleteOnly, setIncompleteOnly] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState(null);
  const [expandedCourses, setExpandedCourses] = useState(() => new Set());
  const [columnsPanelCourse, setColumnsPanelCourse] = useState(null);
  const [columnToRemove, setColumnToRemove] = useState(null);
  async function removeCourseColumn(records, label) {
    const ids = new Set(records.map(r => r.id));
    const next = completedTasks.map(t => ids.has(t.id) && t.sheetDriven
      ? { ...t, customItems: (t.customItems || []).filter(ci => ci.label !== label), updatedAt: new Date().toISOString() }
      : t);
    await saveCompletedTasks(next);
    setColumnToRemove(null);
  }
  const [expandedMfs, setExpandedMfs] = useState(() => new Set());
  // While a search or "incomplete only" filter is active every group is open
  // by default; these sets record groups the user has manually closed.
  const [collapsedCourses, setCollapsedCourses] = useState(() => new Set());
  const [collapsedMfs, setCollapsedMfs] = useState(() => new Set());
  const [expandedTaskId, setExpandedTaskId] = useState(null);
  const [teamEdit, setTeamEdit] = useState(null); // { id, value } while editing the Goalscoring Presentation team inline
  const [idpExpandedTaskId, setIdpExpandedTaskId] = useState(null);
  const [corrOpenTaskId, setCorrOpenTaskId] = useState(null);
  const [corrDraft, setCorrDraft] = useState({ type: CORRESPONDENCE_TYPES[0], date: "", note: "" });
  const [corrCopiedId, setCorrCopiedId] = useState(null);
  const [selectedTaskIds, setSelectedTaskIds] = useState(() => new Set());

  // Jump-to-task: when the Dashboard's Outstanding Coaches list sends us a
  // specific completed-task id (via jumpTaskRef), open the Member
  // Federation and course groups it lives in, expand its own row, and
  // scroll it into view — then clear the request so it only fires once.
  useEffect(() => {
    if (!jumpTaskRef) return;
    const task = completedTasks.find(t2 => t2.id === jumpTaskRef);
    if (!task) return;
    const mfKey = (task.memberFederation || "") || "none";
    const courseKey = (task.courseNumber || "").trim();
    setExpandedMfs(prev => new Set(prev).add(mfKey));
    setExpandedCourses(prev => new Set(prev).add(courseKey));
    setCollapsedMfs(prev => { const n = new Set(prev); n.delete(mfKey); return n; });
    setCollapsedCourses(prev => { const n = new Set(prev); n.delete(courseKey); return n; });
    setExpandedTaskId(jumpTaskRef);
    const timer = setTimeout(() => {
      const rowEl = document.getElementById(`ct-task-${jumpTaskRef}`);
      if (rowEl) rowEl.scrollIntoView({ behavior: "smooth", block: "center" });
      if (onJumpHandledCb) onJumpHandledCb();
    }, 150);
    return () => clearTimeout(timer);
  }, [jumpTaskRef, completedTasks]);

  const [showCourseworkUpload, setShowCourseworkUpload] = useState(false);
  const [courseworkDiplomaType, setCourseworkDiplomaType] = useState("B");
  const [courseworkCourseNumber, setCourseworkCourseNumber] = useState("");
  const [courseworkMemberFederation, setCourseworkMemberFederation] = useState(DEFAULT_MEMBER_FEDERATION);
  const [courseworkCourseTitle, setCourseworkCourseTitle] = useState("AFC/FA B Diploma");
  const [courseworkHeaders, setCourseworkHeaders] = useState(null);
  const [courseworkRawRows, setCourseworkRawRows] = useState(null);
  const [courseworkNameHeader, setCourseworkNameHeader] = useState("");
  const [courseworkFirstNameHeader, setCourseworkFirstNameHeader] = useState("");
  const [courseworkLastNameHeader, setCourseworkLastNameHeader] = useState("");
  const [courseworkClubHeader, setCourseworkClubHeader] = useState("");
  const [courseworkFaHeader, setCourseworkFaHeader] = useState("");
  const [courseworkCetHeader, setCourseworkCetHeader] = useState("");
  const [courseworkGoalscoringHeader, setCourseworkGoalscoringHeader] = useState("");
  const [courseworkOnlineModulesHeader, setCourseworkOnlineModulesHeader] = useState("");
  const [courseworkTopicHeaders, setCourseworkTopicHeaders] = useState(["", "", "", ""]);
  // Sheet-driven checklist (new format): required columns + every other column
  // becomes a tick item. Off = the original fixed-item import.
  const [courseworkSheetDriven, setCourseworkSheetDriven] = useState(true);
  const [courseworkSkipHeaders, setCourseworkSkipHeaders] = useState([]);
  const [courseworkDetectedAttendanceHeaders, setCourseworkDetectedAttendanceHeaders] = useState([]);
  const [courseworkPreview, setCourseworkPreview] = useState(null);
  const [courseworkError, setCourseworkError] = useState("");

  const selectedCoach = coaches.find(c => c.id === form.coachId);

  function setField(key, val) {
    setForm(prev => ({ ...prev, [key]: val }));
  }

  function toggleSessionPlanTopic(topic) {
    setForm(prev => ({
      ...prev,
      sessionPlansDone: { ...prev.sessionPlansDone, [topic]: !prev.sessionPlansDone?.[topic] },
    }));
  }

  function toggleSessionPlanReassessment(topic) {
    setForm(prev => ({
      ...prev,
      sessionPlansReassessmentDone: { ...prev.sessionPlansReassessmentDone, [topic]: !prev.sessionPlansReassessmentDone?.[topic] },
    }));
  }

  function setCourseworkNote(label, text) {
    setForm(prev => ({ ...prev, courseworkNotes: { ...prev.courseworkNotes, [label]: text } }));
  }

  // "Tick all" for the coursework checklist in the form. Covers every checkbox the form
  // offers for this course (Not Yet Competent sessions are skipped — they need a
  // re-observation first). Online Modules is a percentage, so it isn't touched.
  function courseworkTickState(f) {
    const flags = isADiploma(f.courseTitle) ? [] : [["formativeAssessmentDone"]];
    const topicKeys = [];
    const obsBlocks = isADiploma(f.courseTitle) ? diplomaBlocksFor(f.courseTitle, f) : [];
    if (f.sheetDriven) {
      // custom items handled separately
    } else if (isCDiploma(f.courseTitle)) {
      if (f.practicalSessionOutcome !== "Not Yet Competent") flags.push(["practicalSessionDone"]);
    } else if (isBDiploma(f.courseTitle) || isADiploma(f.courseTitle)) {
      flags.push(["goalscoringPresentationDone"], ["gamePlanDone"], ["analysisSessionPlanDone"],
        ["annualPlanDone"], ["sixWeekCycleDone"], ["fcDetailsDone"]);
      if (isBDiploma(f.courseTitle)) flags.push(["coachingSession25MinDone"]);
      const coach = coaches.find(c => c.id === f.coachId);
      ((coach && coach.topics) || []).slice(0, 4).forEach(t => {
        if ((f.sessionPlansOutcomes || {})[t] !== "Not Yet Competent") topicKeys.push(t);
      });
    }
    const allTicked = flags.every(([k]) => !!f[k]) && topicKeys.every(t => !!(f.sessionPlansDone || {})[t]) &&
      obsBlocks.every(b => assessmentObsBlockDone(f, b)) &&
      (f.customItems || []).every(ci => !!ci.done);
    return { flags, topicKeys, obsBlocks, allTicked };
  }
  function toggleAllCoursework() {
    setForm(prev => {
      const { flags, topicKeys, obsBlocks, allTicked } = courseworkTickState(prev);
      const next = !allTicked;
      const out = { ...prev };
      flags.forEach(([k]) => { out[k] = next; });
      out.sessionPlansDone = { ...(prev.sessionPlansDone || {}) };
      topicKeys.forEach(t => { out.sessionPlansDone[t] = next; });
      if (obsBlocks.length) {
        out.assessmentObsBlocks = { ...(prev.assessmentObsBlocks || {}) };
        obsBlocks.forEach(b => { out.assessmentObsBlocks[b] = next; });
        if (next === false) out.assessmentObservationDone = false;
      }
      if (prev.customItems) out.customItems = prev.customItems.map(ci => ({ ...ci, done: next }));
      return out;
    });
  }

  function toggleSixWeekCycle() {
    setForm(prev => {
      const next = !prev.sixWeekCycleDone;
      return { ...prev, sixWeekCycleDone: next, fcDetailsDone: next ? prev.fcDetailsDone : false };
    });
  }

  function handleCourseOptionChange(value) {
    setField("courseOption", value);
    if (value === "__other__") {
      setField("courseTitle", "");
    } else {
      const c = courses.find(co => co.id === value);
      setField("courseTitle", c ? c.title : "");
    }
  }

  function resetForm() {
    setForm(emptyCompletedTaskForm());
    setCoachSearchQuery("");
    setShowForm(false);
    setEditingId(null);
  }

  // Keep your place in the coach list: opening a coach's details swaps their card for a
  // taller form, so on Save / Cancel put the card back at the same spot on the screen
  // instead of leaving the page wherever the form's scrolling ended up.
  const editAnchorRef = useRef(null);
  useEffect(() => {
    if (editingId) return;
    const a = editAnchorRef.current;
    if (!a) return;
    editAnchorRef.current = null;
    const restore = () => {
      const el = document.getElementById(`ct-task-${a.id}`);
      if (!el) return;
      const delta = el.getBoundingClientRect().top - a.top;
      if (Math.abs(delta) > 1) window.scrollBy({ top: delta, left: 0, behavior: "auto" });
    };
    restore();
    requestAnimationFrame(() => { restore(); requestAnimationFrame(restore); });
  }, [editingId]);

  // Data repair — before the courseworkProgress/auto-link bug was fixed,
  // a Not Yet Competent observation could still leave the matching
  // checklist item marked done. The checkbox is now locked from being
  // re-ticked, but that doesn't correct records already saved wrong
  // before the fix. This finds and corrects those specifically.
  function findNycInconsistencies() {
    const affected = [];
    completedTasks.forEach(t => {
      if (isCDiploma(t.courseTitle) && t.practicalSessionOutcome === "Not Yet Competent" && t.practicalSessionDone) {
        affected.push({ taskId: t.id, coachName: t.coachName, label: "Practical Session" });
      }
      if ((isBDiploma(t.courseTitle) || isADiploma(t.courseTitle)) && t.sessionPlansOutcomes) {
        Object.entries(t.sessionPlansOutcomes).forEach(([topic, outcome]) => {
          if (outcome === "Not Yet Competent" && t.sessionPlansDone && t.sessionPlansDone[topic]) {
            affected.push({ taskId: t.id, coachName: t.coachName, label: topic });
          }
        });
      }
    });
    return affected;
  }

  function repairNycInconsistencies() {
    saveCompletedTasks(completedTasks.map(t => {
      let changed = false;
      let next = t;
      if (isCDiploma(t.courseTitle) && t.practicalSessionOutcome === "Not Yet Competent" && t.practicalSessionDone) {
        next = { ...next, practicalSessionDone: false };
        changed = true;
      }
      if ((isBDiploma(t.courseTitle) || isADiploma(t.courseTitle)) && t.sessionPlansOutcomes) {
        const fixedDone = { ...(t.sessionPlansDone || {}) };
        let touchedAny = false;
        Object.entries(t.sessionPlansOutcomes).forEach(([topic, outcome]) => {
          if (outcome === "Not Yet Competent" && fixedDone[topic]) {
            fixedDone[topic] = false;
            touchedAny = true;
          }
        });
        if (touchedAny) {
          next = { ...next, sessionPlansDone: fixedDone };
          changed = true;
        }
      }
      return changed ? { ...next, updatedAt: new Date().toISOString() } : t;
    }));
  }

  function downloadCompletedTasksCsv() {
    const rows = completedTasks.map(t => {
      const coach = coaches.find(c => c.id === t.coachId);
      const { done, total } = courseworkProgress(t, coach?.topics);
      return {
        Coach: t.coachName,
        Course: t.courseTitle,
        "Course Number": t.courseNumber || "",
        "Attendance %": t.attendancePercent,
        "Online Modules %": t.onlineModulesPercent || 0,
        Checkpoint: t.checkpoint || "",
        "Coursework Progress": total > 0 ? `${done}/${total}` : "",
        "Video Link": t.videoLink || "",
      };
    });
    downloadGenericCsv(rows, "completed-coursework.csv");
  }

  function openAddForm() {
    if (showForm || editingId) { resetForm(); return; }
    setShowForm(true);
  }

  function expandCourseGroup(courseNumber) {
    const key = (courseNumber || "").trim();
    setExpandedCourses(prev => {
      const next = new Set(prev);
      next.add(key);
      return next;
    });
    setCollapsedCourses(prev => { const n = new Set(prev); n.delete(key); return n; });
  }

  function startEdit(task) {
    const cardEl = document.getElementById(`ct-task-${task.id}`);
    if (cardEl) editAnchorRef.current = { id: task.id, top: cardEl.getBoundingClientRect().top };
    setEditingId(task.id);
    expandCourseGroup(task.courseNumber);
    const matchedCourse = courses.find(c => c.title === task.courseTitle);
    setForm({
      coachId: task.coachId || "",
      courseOption: matchedCourse ? matchedCourse.id : "__other__",
      courseTitle: task.courseTitle || "",
      courseNumber: task.courseNumber || "",
      memberFederation: task.memberFederation || DEFAULT_MEMBER_FEDERATION,
      attendancePercent: task.attendancePercent != null ? String(task.attendancePercent) : "",
      onlineModulesPercent: task.onlineModulesPercent != null ? String(task.onlineModulesPercent) : "",
      formativeAssessmentDone: !!task.formativeAssessmentDone,
      videoLink: task.videoLink || "",
      checkpoint: task.checkpoint || "",
      team: task.team || "",
      sessionPlansDone: task.sessionPlansDone || {},
      sessionPlansOutcomes: task.sessionPlansOutcomes || {},
      goalscoringPresentationDone: !!task.goalscoringPresentationDone,
      gamePlanDone: !!task.gamePlanDone,
      analysisSessionPlanDone: !!task.analysisSessionPlanDone,
      annualPlanDone: !!task.annualPlanDone,
      coachingSession25MinDone: !!task.coachingSession25MinDone,
      assessmentObservationDone: !!task.assessmentObservationDone,
      assessmentObsBlocks: { ...(task.assessmentObsBlocks || {}) },
      sixWeekCycleDone: task.sixWeekCycleDone != null ? !!task.sixWeekCycleDone : !!task.sixWeekCycleFcDone,
      fcDetailsDone: task.fcDetailsDone != null ? !!task.fcDetailsDone : !!task.sixWeekCycleFcDone,
      practicalSessionDone: !!task.practicalSessionDone,
      practicalSessionOutcome: task.practicalSessionOutcome || "",
      practicalReassessmentDone: !!task.practicalReassessmentDone,
      sessionPlansReassessmentDone: task.sessionPlansReassessmentDone || {},
      courseworkNotes: task.courseworkNotes || {},
      sheetDriven: !!task.sheetDriven,
      customItems: task.customItems || [],
    });
    const matchedCoach = coaches.find(c => c.id === task.coachId);
    setCoachSearchQuery(matchedCoach ? matchedCoach.name : "");
  }

  // What still stops "Save Record" (empty when it can be saved). Only the coach, the
  // course and attendance % are required; everything else on the form is optional.
  function saveBlocker() {
    if (!form.coachId) return "Pick the coach from the list that appears as you type — typing the name alone isn't enough. (Not listed? Add them in Coaches & CETs first.)";
    if (!form.courseTitle.trim()) return "Choose a course (or type your own under Other).";
    if (form.attendancePercent === "") return "Enter Attendance % (0–100).";
    const pct = Number(form.attendancePercent);
    if (isNaN(pct) || pct < 0 || pct > 100) return "Attendance % must be between 0 and 100.";
    return "";
  }
  function canSave() {
    return !saveBlocker();
  }

  function saveTask() {
    if (!canSave()) return;
    const coach = coaches.find(c => c.id === form.coachId);
    // Start from the original record (when editing) so fields managed
    // outside this form — Progress Tracking's blockStatuses, the next-
    // level recommendation — aren't silently wiped just because someone
    // edited an unrelated field like attendance here.
    const original = editingId ? (completedTasks.find(t => t.id === editingId) || {}) : {};
    const record = {
      ...original,
      id: editingId || uid(),
      coachId: form.coachId,
      coachName: coach ? coach.name : "",
      courseTitle: tidyCourseText(form.courseTitle),
      courseNumber: tidyCourseText(form.courseNumber),
      memberFederation: form.memberFederation || DEFAULT_MEMBER_FEDERATION,
      attendancePercent: Math.max(0, Math.min(100, Math.round(Number(form.attendancePercent)))),
      onlineModulesPercent: form.onlineModulesPercent === "" ? 0 : Math.max(0, Math.min(100, Math.round(Number(form.onlineModulesPercent)))),
      formativeAssessmentDone: !!form.formativeAssessmentDone,
      videoLink: form.videoLink.trim(),
      checkpoint: form.checkpoint.trim(),
      team: form.team.trim(),
      sessionPlansDone: form.sessionPlansDone || {},
      sessionPlansOutcomes: form.sessionPlansOutcomes || {},
      goalscoringPresentationDone: form.goalscoringPresentationDone,
      gamePlanDone: form.gamePlanDone,
      analysisSessionPlanDone: form.analysisSessionPlanDone,
      annualPlanDone: form.annualPlanDone,
      coachingSession25MinDone: form.coachingSession25MinDone,
      assessmentObservationDone: form.assessmentObservationDone,
      assessmentObsBlocks: form.assessmentObsBlocks || {},
      sixWeekCycleDone: form.sixWeekCycleDone,
      fcDetailsDone: form.sixWeekCycleDone ? form.fcDetailsDone : false,
      practicalSessionDone: form.practicalSessionDone,
      practicalSessionOutcome: form.practicalSessionOutcome || "",
      practicalReassessmentDone: form.practicalReassessmentDone,
      sessionPlansReassessmentDone: form.sessionPlansReassessmentDone || {},
      courseworkNotes: form.courseworkNotes || {},
      ...(original.sheetDriven ? { customItems: form.customItems || original.customItems || [] } : {}),
      updatedAt: new Date().toISOString(),
    };
    if (editingId) {
      saveCompletedTasks(completedTasks.map(t => t.id === editingId ? record : t));
    } else {
      saveCompletedTasks([...completedTasks, record]);
      expandCourseGroup(record.courseNumber);
    }
    resetForm();
  }

  function deleteTask(id) {
    saveCompletedTasks(completedTasks.filter(t => t.id !== id));
    setConfirmDeleteId(null);
  }

  function toggleTaskSelected(id) {
    setSelectedTaskIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }

  function toggleSelectAllInGroup(groupTasks) {
    const ids = groupTasks.map(t => t.id);
    const allSelected = ids.every(id => selectedTaskIds.has(id));
    setSelectedTaskIds(prev => {
      const next = new Set(prev);
      ids.forEach(id => { if (allSelected) next.delete(id); else next.add(id); });
      return next;
    });
  }

  function deleteSelectedInGroup(groupTasks) {
    const ids = groupTasks.map(t => t.id).filter(id => selectedTaskIds.has(id));
    if (ids.length === 0) return;
    onBulkDelete(ids);
    setSelectedTaskIds(prev => {
      const next = new Set(prev);
      ids.forEach(id => next.delete(id));
      return next;
    });
  }

  // Bulk-fixes the exact gap that caused it: records imported via the
  // Coursework CSV tool with the (now-required) Course Number left blank
  // never show under Open/Completed Courses and never auto-fill in New
  // Observation, since both key off courseNumber. This lets a whole batch
  // be corrected in one action instead of editing each record by hand.
  const [bulkCourseNumberInputs, setBulkCourseNumberInputs] = useState({});
  const [bulkMfInputs, setBulkMfInputs] = useState({});
  // Rename a course after it was added (server-side: updates records, access lists, etc.).
  const [renameFor, setRenameFor] = useState(null); // course number being renamed
  const [renameValue, setRenameValue] = useState("");
  const [renameName, setRenameName] = useState("");
  const [renamePin, setRenamePin] = useState("");
  const [renameErr, setRenameErr] = useState("");
  const [renameBusy, setRenameBusy] = useState(false);
  const canRenameCourses = session && session.kind === "admin" && ["master", "lead", "coordinator"].includes(session.tier);
  async function submitRename() {
    const next = tidyCourseText(renameValue);
    if (!next) { setRenameErr("Enter the new Course Number / Name."); return; }
    setRenameBusy(true); setRenameErr("");
    try {
      const res = await fetch("/api/admin/rename-course", {
        method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: renameName, pin: renamePin, courseNumber: renameFor, newCourseNumber: next }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) { setRenameErr(j.error || "Could not rename the course."); setRenameBusy(false); return; }
      window.location.reload(); // everything keyed by the old name is reloaded under the new one
    } catch (e) { setRenameErr("Could not reach the server."); setRenameBusy(false); }
  }
  const [savingCandidatePdfId, setSavingCandidatePdfId] = useState(null);
  const [savingCourseReportPdf, setSavingCourseReportPdf] = useState(null);

  async function handleSaveCourseReportPdf(group, incompleteOnly) {
    setSavingCourseReportPdf(incompleteOnly ? "incomplete" : "full");
    try {
      const html = buildCourseReportHtml(group, coaches, incompleteOnly);
      const filename = `course-report-${(group.courseNumber || "course").replace(/[^a-z0-9]+/gi, "-")}${incompleteOnly ? "-outstanding" : ""}.pdf`;
      await saveHtmlAsPdf(html, filename);
    } catch (e) { /* saveHtmlAsPdf already surfaces its own failure */ }
    setSavingCourseReportPdf(null);
  }


  // Candidate progress tracking (Tracking Ahead / On Track / Needs
  // Assistance), set per diploma block. Visible to any CET; only settable
  // by a Course Admin (for their own assigned course), MF Admin (for
  // their MF), or Master. Auth here persists for the rest of this tab
  // visit once entered, rather than re-prompting per candidate — the
  // per-candidate course-access check still applies on every actual save.
  const PROGRESS_STATUSES = ["Tracking Ahead", "On Track", "Needs Assistance"];
  const [progressAuthed, setProgressAuthed] = useState(false);
  const [progressAuthMatch, setProgressAuthMatch] = useState(null);
  // Already signed in as an admin: that PIN login is enough, so don't ask again
  // for the per-card unlock (it also isn't shown on C Diploma cards).
  useEffect(() => {
    if (!session || session.kind !== "admin" || progressAuthed) return;
    setProgressAuthed(true);
    setProgressAuthMatch({
      name: session.name,
      role: session.tier === "master" ? undefined : session.tier,
      memberFederations: session.memberFederations || [],
      assignedCourseNumbers: session.assignedCourseNumbers || [],
      coordinatorMfs: session.coordinatorMfs || [],
    });
  }, [session, progressAuthed]);
  const [progressAuthName, setProgressAuthName] = useState("");
  const [progressAuthPin, setProgressAuthPin] = useState("");
  const [progressAuthError, setProgressAuthError] = useState(false);
  const [progressAuthForTaskId, setProgressAuthForTaskId] = useState(null);
  // Which single past block (if any) is currently unlocked for editing,
  // per task — MA Admin only. Reset once they leave that block.
  const [reopenedBlockByTask, setReopenedBlockByTask] = useState({});
  const [reopenAuthForTaskBlock, setReopenAuthForTaskBlock] = useState(null);
  const [recommendNotesDraft, setRecommendNotesDraft] = useState({});

  function blockOptionsForTask(task) {
    return diplomaBlocksFor(task.courseTitle, task);
  }

  // The block currently being tracked — the first one with no status
  // recorded yet, or the last block if every one has already been set.
  // Only this block (plus a Master-reopened past block) is editable;
  // everything before it is shown as locked history as the course
  // progresses through its blocks. A block that's been explicitly
  // Provisionally Closed for the whole course counts as settled here too,
  // even for a candidate who never got an individual status recorded for
  // it — closing a block is a course-wide decision to move everyone on.
  function activeBlockForTask(task) {
    const opts = blockOptionsForTask(task);
    if (opts.length === 0) return null;
    const statuses = task.blockStatuses || {};
    const closedForCourse = new Set(closedCourseBlocks[(task.courseNumber || "").trim()] || []);
    return opts.find(b => !statuses[b] && !closedForCourse.has(b)) || opts[opts.length - 1];
  }

  async function handleProgressAuth() {
    if (isLockedOut(adminLockouts, progressAuthName)) {
      setProgressAuthError(true);
      return;
    }
    const { match } = await verifyAdmin(progressAuthName, progressAuthPin, "Progress tracking");
    if (!match) {
      setProgressAuthError(true);
      return;
    }
    setProgressAuthed(true);
    setProgressAuthMatch(match);
    setProgressAuthError(false);
    setProgressAuthForTaskId(null);
    // A fresh sign-in resolves any pending reopen request too, if this
    // admin turns out to be Master. If they're valid but not Master, the
    // reopen request stays open with a clear reason rather than silently
    // doing nothing.
    if (reopenAuthForTaskBlock) {
      if (isMasterAdmin(match)) {
        const { taskId, block } = reopenAuthForTaskBlock;
        setReopenedBlockByTask(prev => ({ ...prev, [taskId]: block }));
        setReopenAuthForTaskBlock(null);
      } else {
        setProgressAuthError(true);
      }
    }
    if (groupCloseAuthFor) {
      if (adminHasCourseAccess(match, groupCloseAuthFor.courseNumber, groupCloseAuthFor.mfKey)) {
        performCloseBlock(groupCloseAuthFor.courseNumber, groupCloseAuthFor.block, groupCloseAuthFor.isFinal);
        setGroupCloseAuthFor(null);
      } else {
        setProgressAuthError(true);
      }
    }
  }

  function addCorrespondence(task) {
    const note = corrDraft.note.trim();
    const entry = { id: uid(), type: corrDraft.type, date: corrDraft.date || todayLocalISO(), note, by: session?.name || "" };
    saveCompletedTasks(completedTasks.map(t => t.id === task.id
      ? { ...t, correspondence: [...(t.correspondence || []), entry], updatedAt: new Date().toISOString() }
      : t));
    setCorrDraft({ type: CORRESPONDENCE_TYPES[0], date: "", note: "" });
  }

  function deleteCorrespondence(task, entryId) {
    saveCompletedTasks(completedTasks.map(t => t.id === task.id
      ? { ...t, correspondence: (t.correspondence || []).filter(e => e.id !== entryId), updatedAt: new Date().toISOString() }
      : t));
  }

  function copyCorrespondenceDraft(task, suggestion) {
    const text = `Subject: ${suggestion.subject}\n\n${suggestion.body}`;
    try { navigator.clipboard.writeText(text); } catch (e) { /* clipboard unavailable */ }
    setCorrCopiedId(task.id);
    setTimeout(() => setCorrCopiedId(null), 2000);
  }

  function setBlockStatus(task, block, status) {
    if (!progressAuthed || !adminHasCourseAccess(progressAuthMatch, task.courseNumber, task.memberFederation)) {
      setProgressAuthForTaskId(task.id);
      setProgressAuthName(""); setProgressAuthPin(""); setProgressAuthError(false);
      return;
    }
    saveCompletedTasks(completedTasks.map(t => t.id === task.id
      ? { ...t, blockStatuses: { ...(t.blockStatuses || {}), [block]: status }, updatedAt: new Date().toISOString() }
      : t));
  }

  // Classroom engagement, 0-3, per block. Same permission as Progress Tracking.
  // Tapping the current rank again clears it.
  function setBlockEngagement(task, block, level) {
    if (!progressAuthed || !adminHasCourseAccess(progressAuthMatch, task.courseNumber, task.memberFederation)) {
      setProgressAuthForTaskId(task.id);
      setProgressAuthName(""); setProgressAuthPin(""); setProgressAuthError(false);
      return;
    }
    const next = { ...(task.blockEngagement || {}) };
    if (next[block] === level) delete next[block]; else next[block] = level;
    saveCompletedTasks(completedTasks.map(t => t.id === task.id
      ? { ...t, blockEngagement: next, updatedAt: new Date().toISOString() }
      : t));
  }

  function setBlockNote(task, block, note) {
    if (!progressAuthed || !adminHasCourseAccess(progressAuthMatch, task.courseNumber, task.memberFederation)) {
      setProgressAuthForTaskId(task.id);
      setProgressAuthName(""); setProgressAuthPin(""); setProgressAuthError(false);
      return;
    }
    saveCompletedTasks(completedTasks.map(t => t.id === task.id
      ? { ...t, blockNotes: { ...(t.blockNotes || {}), [block]: note }, updatedAt: new Date().toISOString() }
      : t));
  }

  // B Diploma candidates can be recommended for A Diploma; C Diploma
  // candidates for B Diploma. No recommendation exists at A Diploma
  // itself (no higher tier was specified for it).
  function recommendationLabelFor(courseTitle) {
    if (isBDiploma(courseTitle)) return "Recommend for A Dip";
    if (isCDiploma(courseTitle)) return "Recommend for B Dip";
    return null;
  }

  function promptUnlockFor(task) {
    setProgressAuthForTaskId(task.id);
    setProgressAuthName(""); setProgressAuthPin(""); setProgressAuthError(false);
  }

  function setRecommendation(task, recommend, notes) {
    if (!progressAuthed || !adminHasCourseAccess(progressAuthMatch, task.courseNumber, task.memberFederation)) {
      setProgressAuthForTaskId(task.id);
      setProgressAuthName(""); setProgressAuthPin(""); setProgressAuthError(false);
      return;
    }
    saveCompletedTasks(completedTasks.map(t => t.id === task.id
      ? { ...t, recommendNextLevel: recommend, recommendNextLevelNotes: notes, updatedAt: new Date().toISOString() }
      : t));
  }

  // Reopening an already-locked past block is MA Admin only, stricter
  // than the course-scoped access that governs the active block.
  function requestReopenBlock(task, block) {
    if (progressAuthed && isMasterAdmin(progressAuthMatch)) {
      setReopenedBlockByTask(prev => ({ ...prev, [task.id]: block }));
      return;
    }
    setReopenAuthForTaskBlock({ taskId: task.id, block });
    setProgressAuthForTaskId(null);
    setProgressAuthName(""); setProgressAuthPin(""); setProgressAuthError(false);
  }

  // Provisional Block Close / Close Block & Course — a course-wide action
  // (not per-candidate) that moves the whole cohort's active block
  // forward. The final block's close also marks the course itself closed
  // (same closedCourseNumbers list the Dashboard already uses) and opens
  // the Course Report.
  const [groupCloseAuthFor, setGroupCloseAuthFor] = useState(null);
  const [courseReportNumber, setCourseReportNumber] = useState(null);

  function performCloseBlock(courseNumber, block, isFinal) {
    const current = closedCourseBlocks[courseNumber] || [];
    if (!current.includes(block)) {
      saveClosedCourseBlocks({ ...closedCourseBlocks, [courseNumber]: [...current, block] });
    }
    if (isFinal) {
      if (!closedCourseNumbers.includes(courseNumber)) {
        saveClosedCourseNumbers([...closedCourseNumbers, courseNumber]);
      }
      setCourseReportNumber(courseNumber);
    }
  }

  function requestCloseBlock(courseNumber, mfKey, block, isFinal) {
    if (progressAuthed && adminHasCourseAccess(progressAuthMatch, courseNumber, mfKey)) {
      performCloseBlock(courseNumber, block, isFinal);
      return;
    }
    setGroupCloseAuthFor({ courseNumber, mfKey, block, isFinal });
    setProgressAuthForTaskId(null); setReopenAuthForTaskBlock(null);
    setProgressAuthName(""); setProgressAuthPin(""); setProgressAuthError(false);
  }


  async function handleSaveCandidatePdf(t, cardCoach) {
    setSavingCandidatePdfId(t.id);
    try {
      const filename = `${(t.coachName || "candidate").replace(/[^a-z0-9]+/gi, "-")}-report.pdf`;
      await saveHtmlAsPdf(buildCandidateHtml(t, cardCoach, observations, true), filename);
    } catch (e) {
      alert("Couldn't generate the PDF file — try Download HTML instead.");
    }
    setSavingCandidatePdfId(null);
  }

  const [savingOutstandingPdfId, setSavingOutstandingPdfId] = useState(null);
  const [showNycRepair, setShowNycRepair] = useState(false);
  const [nycRepairAuthName, setNycRepairAuthName] = useState("");
  const [nycRepairAuthPin, setNycRepairAuthPin] = useState("");
  const [nycRepairAuthError, setNycRepairAuthError] = useState(false);
  const [nycRepairAuthed, setNycRepairAuthed] = useState(false);
  const [nycRepairDone, setNycRepairDone] = useState(0);

  async function handleNycRepairAuth() {
    if (isLockedOut(adminLockouts, nycRepairAuthName)) {
      setNycRepairAuthError(true);
      return;
    }
    const { match } = await verifyAdmin(nycRepairAuthName, nycRepairAuthPin, "NYC repair");
    if (!match || !isMasterAdmin(match)) {
      setNycRepairAuthError(true);
      return;
    }
    setNycRepairAuthed(true);
    setNycRepairAuthError(false);
  }


  async function handleSaveOutstandingPdf(t, cardCoach) {
    setSavingOutstandingPdfId(t.id);
    try {
      const filename = `${(t.coachName || "candidate").replace(/[^a-z0-9]+/gi, "-")}-outstanding.pdf`;
      await saveHtmlAsPdf(buildOutstandingCandidateHtml(t, cardCoach), filename);
    } catch (e) {
      alert("Couldn't generate the PDF file — try again.");
    }
    setSavingOutstandingPdfId(null);
  }


  function applyBulkCourseNumber(groupKey, groupTasks) {
    const raw = (bulkCourseNumberInputs[groupKey] || "").trim();
    if (!raw) return;
    const ids = new Set(groupTasks.map(t => t.id).filter(id => selectedTaskIds.has(id)));
    if (ids.size === 0) return;
    saveCompletedTasks(completedTasks.map(t => ids.has(t.id) ? { ...t, courseNumber: raw, updatedAt: new Date().toISOString() } : t));
    setBulkCourseNumberInputs(prev => ({ ...prev, [groupKey]: "" }));
    setSelectedTaskIds(prev => {
      const next = new Set(prev);
      ids.forEach(id => next.delete(id));
      return next;
    });
    expandCourseGroup(raw);
  }

  function applyBulkMemberFederation(groupKey, groupTasks) {
    const mfKey = bulkMfInputs[groupKey];
    if (!mfKey) return;
    const ids = new Set(groupTasks.map(t => t.id).filter(id => selectedTaskIds.has(id)));
    if (ids.size === 0) return;
    saveCompletedTasks(completedTasks.map(t => ids.has(t.id) ? { ...t, memberFederation: mfKey, updatedAt: new Date().toISOString() } : t));
    setBulkMfInputs(prev => ({ ...prev, [groupKey]: "" }));
    setSelectedTaskIds(prev => {
      const next = new Set(prev);
      ids.forEach(id => next.delete(id));
      return next;
    });
    setExpandedMfs(prev => new Set(prev).add(mfKey));
  }

  function selectDiplomaType(type) {
    setCourseworkDiplomaType(type);
    setCourseworkCourseTitle(type === "C" ? "AFC/FA C Diploma" : type === "A" ? "AFC/FA A Diploma" : "AFC/FA B Diploma");
    setCourseworkPreview(null);
    if (courseworkHeaders) {
      setCourseworkGoalscoringHeader(
        type === "C"
          ? guessSessionActivityHeader(courseworkHeaders)
          : courseworkHeaders.find(h => /goalscoring/i.test(h)) || ""
      );
    }
  }

  function handleCourseworkFile(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    setCourseworkError(""); setCourseworkPreview(null);
    setCourseworkHeaders(null); setCourseworkRawRows(null);
    const numMatch = file.name.match(/\b(2\d{2})\b/);
    if (numMatch) setCourseworkCourseNumber(numMatch[1]);
    Papa.parse(file, {
      header: true, skipEmptyLines: true,
      complete: (result) => {
        const rows = result.data;
        if (!rows.length) { setCourseworkError("No rows found in file."); return; }
        const headers = (result.meta.fields || []).filter(h => h && h.trim());
        if (!headers.length) { setCourseworkError("Could not read column headers from this file — check it has a header row."); return; }
        setCourseworkHeaders(headers);
        setCourseworkRawRows(rows);
        // Some exports (Football Australia's registration system among them)
        // split the name into separate First Name / Last Name columns rather
        // than one combined column. Detect that pair specifically and prefer
        // it — falling back to single-column detection only when no pair
        // exists — since guessing a single "name" column here would silently
        // pick up First Name alone and drop every surname on import.
        const firstNameHeader = headers.find(h => /^first\s*name$/i.test(h.trim())) || "";
        const lastNameHeader = headers.find(h => /^last\s*name$/i.test(h.trim())) || "";
        const hasFirstLastPair = !!(firstNameHeader && lastNameHeader);
        const nameHeader = hasFirstLastPair ? "__firstlast__" : (
          headers.find(h => h.trim().toLowerCase() === "name")
          || headers.find(h => /^coach(es)?['\u2019]?s?\s*name$/i.test(h.trim()))
          || headers.find(h => /candidate\s*name/i.test(h))
          || headers.find(h => /name/i.test(h) && !/club|team/i.test(h))
          || headers.find(h => /candidate|coach/i.test(h))
          || headers[0]
        );
        const clubHeader = guessClubHeader(headers);
        const faHeader = headers.find(h => h.trim().toLowerCase() === "fa number")
          || headers.find(h => /fa\s*(number|no\.?|#|reg(istration)?|id)/i.test(h))
          || headers.find(h => /^fa$/i.test(h.trim()))
          || headers.find(h => /^username$/i.test(h.trim())) || "";
        setCourseworkFirstNameHeader(firstNameHeader);
        setCourseworkLastNameHeader(lastNameHeader);
        const cetHeader = guessCetHeader(headers);
        const onlineModulesHeader = guessOnlineModulesHeader(headers);
        setCourseworkNameHeader(nameHeader);
        setCourseworkClubHeader(clubHeader);
        setCourseworkFaHeader(faHeader);
        setCourseworkCetHeader(cetHeader);
        setCourseworkOnlineModulesHeader(onlineModulesHeader);
        setCourseworkGoalscoringHeader(
          courseworkDiplomaType === "C"
            ? guessSessionActivityHeader(headers)
            : headers.find(h => /goalscoring/i.test(h)) || ""
        );
        setCourseworkTopicHeaders([1, 2, 3, 4].map(n => guessTopicHeader(headers, n)));
        setCourseworkSkipHeaders(headers.filter(h => /comment|note|email|phone|mobile|dob|birth|address|timestamp|^id$|gender|suburb|postcode|external system|^username$|^courses?$|^course\s*#|candidate\s*#|^department$|group\s*number|^person(first|last)name$/i.test(h)));
        setCourseworkDetectedAttendanceHeaders([]);
      },
      error: () => setCourseworkError("Could not read file. Make sure it's a valid CSV."),
    });
    e.target.value = "";
  }

  function generateCourseworkPreview() {
    if (!courseworkRawRows || !courseworkNameHeader) return;
    if (!courseworkCourseNumber.trim()) {
      setCourseworkError("Course Number / Name is required — without it, the imported records won't show up under Open/Completed Courses or auto-fill in New Observation.");
      setCourseworkPreview(null);
      return;
    }
    const excluded = new Set([courseworkNameHeader, courseworkFirstNameHeader, courseworkLastNameHeader, courseworkClubHeader, courseworkFaHeader, courseworkCetHeader, courseworkOnlineModulesHeader, ...courseworkTopicHeaders].filter(Boolean));
    const attendanceHeaders = courseworkHeaders.filter(h => !excluded.has(h) && isDateColumnHeader(h, courseworkDiplomaType));
    if (!attendanceHeaders.length) {
      setCourseworkError('No date-format attendance columns found — expected headers like "12/07/2026 (3)" with a bracketed session number.');
      setCourseworkPreview(null);
      return;
    }
    const nameMapped = courseworkNameHeader === "__firstlast__" ? !!(courseworkFirstNameHeader && courseworkLastNameHeader) : !!courseworkNameHeader;
    if (courseworkSheetDriven && !nameMapped) {
      setCourseworkError("Course specific needs a Name column (or First + Last Name) matched above. Everything else is optional and comes from whatever columns your sheet has.");
      setCourseworkPreview(null);
      return;
    }
    const extraHeaders = courseworkSheetDriven
      ? courseworkHeaders.filter(h => h && h.trim() && !excluded.has(h) && !attendanceHeaders.includes(h) && !courseworkSkipHeaders.includes(h))
      : [];
    const maxSessions = courseworkDiplomaType === "C" ? 4 : courseworkDiplomaType === "A" ? 12 : 9;
    let skippedBlankName = 0;
    const preview = courseworkRawRows.map(r => {
      const coachName = courseworkNameHeader === "__firstlast__"
        ? [r[courseworkFirstNameHeader], r[courseworkLastNameHeader]].map(v => (v || "").toString().trim()).filter(Boolean).join(" ")
        : (r[courseworkNameHeader] || "").toString().trim();
      if (!coachName) { skippedBlankName++; return null; }
      const club = courseworkClubHeader ? (r[courseworkClubHeader] || "").toString().trim() : "";
      const faNumber = courseworkFaHeader ? (r[courseworkFaHeader] || "").toString().trim() : "";
      const cetName = courseworkCetHeader ? (r[courseworkCetHeader] || "").toString().trim() : "";
      const goalscoringTeam = courseworkGoalscoringHeader ? (r[courseworkGoalscoringHeader] || "").toString().trim() : "";
      const onlineModulesPct = courseworkOnlineModulesHeader ? parseOnlineModulesCell(r[courseworkOnlineModulesHeader]) : null;
      const attended = Math.min(attendanceHeaders.filter(h => isAttendedCell(r[h], courseworkDiplomaType)).length, maxSessions);
      const total = maxSessions;
      const pct = Math.round((attended / total) * 100);
      const matchedCoach = coaches.find(c => c.name.toLowerCase() === coachName.toLowerCase());
      const topics = courseworkDiplomaType !== "C"
        ? courseworkTopicHeaders.map((h, i) => {
            const val = h ? (r[h] || "").toString().trim() : "";
            return val || (courseworkSheetDriven ? "" : `Session Topic ${i + 1}`);
          }).filter(Boolean)
        : [];
      const customItems = extraHeaders.map(h => ({ label: h.trim(), done: isTickedCell(r[h]) }));
      return { coachName, club, faNumber, cetName, goalscoringTeam, onlineModulesPct, attended, total, pct, matchedCoach, topics, customItems };
    }).filter(Boolean);
    if (!preview.length) {
      setCourseworkError("No valid coach rows found using that name column — try a different one.");
      setCourseworkPreview(null);
      return;
    }
    setCourseworkError(
      skippedBlankName > 0
        ? `Note: ${skippedBlankName} of ${courseworkRawRows.length} rows had a blank value in the selected name column and were skipped — check those rows in the source file if that count looks wrong.`
        : ""
    );
    setCourseworkPreview(preview);
    setCourseworkDetectedAttendanceHeaders(attendanceHeaders);
  }

  async function confirmCourseworkImport() {
    if (!courseworkPreview) return;
    const updatedCoaches = [...coaches];
    const updatedTasks = [...completedTasks];
    courseworkPreview.forEach(p => {
      let coach = p.matchedCoach || updatedCoaches.find(c => c.name.toLowerCase() === p.coachName.toLowerCase());
      if (!coach) {
        coach = { id: uid(), name: p.coachName, club: p.club || "", level: "", topics: courseworkDiplomaType !== "C" ? p.topics : [], faNumber: p.faNumber || "" };
        updatedCoaches.push(coach);
      } else {
        const idx = updatedCoaches.findIndex(c => c.id === coach.id);
        const patch = {};
        if (courseworkDiplomaType !== "C") patch.topics = p.topics;
        if (p.faNumber && !coach.faNumber) patch.faNumber = p.faNumber;
        if (Object.keys(patch).length) {
          updatedCoaches[idx] = { ...coach, ...patch };
          coach = updatedCoaches[idx];
        }
      }
      const existingIdx = updatedTasks.findIndex(t => t.coachId === coach.id && cnEq(t.courseNumber, courseworkCourseNumber));
      if (existingIdx !== -1) {
        updatedTasks[existingIdx] = {
          ...updatedTasks[existingIdx],
          attendancePercent: p.pct,
          onlineModulesPercent: p.onlineModulesPct != null ? p.onlineModulesPct : (updatedTasks[existingIdx].onlineModulesPercent || 0),
          team: p.goalscoringTeam || p.club || updatedTasks[existingIdx].team || "",
          cet: p.cetName || updatedTasks[existingIdx].cet || "",
          memberFederation: courseworkMemberFederation,
          ...(updatedTasks[existingIdx].sheetDriven ? { customItems: mergeCustomItems(updatedTasks[existingIdx].customItems, p.customItems) } : {}),
          updatedAt: new Date().toISOString(),
        };
      } else {
        updatedTasks.push({
          id: uid(),
          coachId: coach.id,
          coachName: coach.name,
          courseTitle: courseworkCourseTitle.trim() || (courseworkDiplomaType === "C" ? "AFC/FA C Diploma" : courseworkDiplomaType === "A" ? "AFC/FA A Diploma" : "AFC/FA B Diploma"),
          courseNumber: courseworkCourseNumber.trim(),
          memberFederation: courseworkMemberFederation,
          attendancePercent: p.pct,
          onlineModulesPercent: p.onlineModulesPct != null ? p.onlineModulesPct : 0,
          checkpoint: "",
          team: p.goalscoringTeam || p.club || "",
          cet: p.cetName || "",
          sessionPlansDone: {},
          sessionPlansOutcomes: {},
          goalscoringPresentationDone: false,
          gamePlanDone: false,
          analysisSessionPlanDone: false,
          annualPlanDone: false,
          coachingSession25MinDone: false,
          assessmentObservationDone: false,
          sixWeekCycleDone: false,
          fcDetailsDone: false,
          practicalSessionDone: false,
          practicalSessionOutcome: "",
          practicalReassessmentDone: false,
          sessionPlansReassessmentDone: {},
          ...(courseworkSheetDriven ? { sheetDriven: true, customItems: p.customItems || [] } : {}),
          updatedAt: new Date().toISOString(),
        });
      }
    });
    try {
      setCourseworkError("");
      await saveCoaches(updatedCoaches, { changedOnly: true });
      await saveCompletedTasks(updatedTasks, { changedOnly: true });
    } catch (e) {
      setCourseworkError(`The import could not be saved (${(e && e.message) || "unknown error"}). Some records may have been saved. Check the Coaches list, then try again.`);
      return;
    }
    expandCourseGroup(courseworkCourseNumber);
    setCourseworkPreview(null);
    setShowCourseworkUpload(false);
  }

  function cancelCourseworkUpload() {
    setShowCourseworkUpload(false);
    setCourseworkPreview(null);
    setCourseworkError("");
    setCourseworkHeaders(null);
    setCourseworkRawRows(null);
    setCourseworkNameHeader("");
    setCourseworkFirstNameHeader("");
    setCourseworkLastNameHeader("");
    setCourseworkClubHeader("");
    setCourseworkFaHeader("");
    setCourseworkCetHeader("");
    setCourseworkGoalscoringHeader("");
    setCourseworkOnlineModulesHeader("");
    setCourseworkTopicHeaders(["", "", "", ""]);
    setCourseworkDetectedAttendanceHeaders([]);
  }

  function toggleCourseExpand(courseNumber) {
    const setter = (searchQuery.trim() || incompleteOnly) ? setCollapsedCourses : setExpandedCourses;
    setter(prev => {
      const next = new Set(prev);
      if (next.has(courseNumber)) next.delete(courseNumber); else next.add(courseNumber);
      return next;
    });
  }

  function groupTasksForDisplay(tasks) {
    const map = {};
    const noCourseNumber = [];
    tasks.forEach(t => {
      const num = (t.courseNumber || "").trim();
      if (!num) { noCourseNumber.push(t); return; }
      const mk = cnKey(num);
      if (!map[mk]) map[mk] = { courseNumber: num, courseTitle: t.courseTitle, records: [] };
      map[mk].records.push(t);
    });
    const groups = Object.values(map).sort(courseNumericSort);
    if (noCourseNumber.length) groups.push({ courseNumber: "", courseTitle: "No Course Number / Name", records: noCourseNumber });
    return groups;
  }

  // Generic coursework-item toggle for the Course Report, where multiple
  // different candidates' items get toggled directly rather than through
  // the single-record edit form's local state.
  function toggleCourseworkItemForTask(task, label) {
    if (!progressAuthed || !adminHasCourseAccess(progressAuthMatch, task.courseNumber, task.memberFederation)) {
      setProgressAuthForTaskId(task.id);
      setProgressAuthName(""); setProgressAuthPin(""); setProgressAuthError(false);
      return;
    }
    const cardCoach = coaches.find(c => c.id === task.coachId);
    const updated = applyCourseworkToggle(task, label, cardCoach?.topics);
    saveCompletedTasks(completedTasks.map(t => t.id === task.id ? updated : t));
  }

  // Inline edit of the team shown next to Goalscoring Presentation. Same access check as ticking an item.
  function saveTeamForTask(task, value) {
    if (!progressAuthed || !adminHasCourseAccess(progressAuthMatch, task.courseNumber, task.memberFederation)) {
      setProgressAuthForTaskId(task.id);
      setProgressAuthName(""); setProgressAuthPin(""); setProgressAuthError(false);
      return;
    }
    saveCompletedTasks(completedTasks.map(r => r.id === task.id ? { ...r, team: value.trim(), updatedAt: new Date().toISOString() } : r));
    setTeamEdit(null);
  }

  function renderCourseReport() {
    const group = groupTasksForDisplay(completedTasks).find(g => g.courseNumber === courseReportNumber);
    if (!group) return null;
    return (
      <div className="fixed inset-0 z-40 bg-black/40 flex items-start justify-center overflow-y-auto py-8 px-4">
        <div className="bg-white rounded-xl max-w-3xl w-full p-5 space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h3 className="text-lg font-bold text-slate-900">Course Report — #{group.courseNumber}</h3>
              <p className="text-sm text-slate-500">{group.courseTitle} · {group.records.length} coach{group.records.length === 1 ? "" : "es"}</p>
            </div>
            <button onClick={() => setCourseReportNumber(null)} className="text-slate-500 hover:text-slate-600"><X className="w-5 h-5" /></button>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <button onClick={() => handleSaveCourseReportPdf(group, false)} disabled={savingCourseReportPdf !== null}
              className="flex items-center gap-1.5 text-xs font-semibold text-emerald-700 border border-emerald-300 px-2.5 py-1.5 rounded-lg hover:bg-emerald-50 disabled:opacity-50">
              <FileText className="w-3.5 h-3.5" /> {savingCourseReportPdf === "full" ? "Saving..." : "Save Full Report (PDF)"}
            </button>
            <button onClick={() => handleSaveCourseReportPdf(group, true)} disabled={savingCourseReportPdf !== null}
              className="flex items-center gap-1.5 text-xs font-semibold text-amber-700 border border-amber-300 px-2.5 py-1.5 rounded-lg hover:bg-amber-50 disabled:opacity-50">
              <FileText className="w-3.5 h-3.5" /> {savingCourseReportPdf === "incomplete" ? "Saving..." : "Save Outstanding Only (PDF)"}
            </button>
          </div>
          {recommendationLabelFor(group.courseTitle) && (() => {
            const recommended = group.records.filter(t => t.recommendNextLevel);
            if (recommended.length === 0) return null;
            return (
              <div className="rounded-lg border border-sky-200 bg-sky-50 p-3">
                <p className="text-xs font-bold uppercase tracking-wide text-sky-700 mb-1.5">{recommendationLabelFor(group.courseTitle)} ({recommended.length})</p>
                <ul className="space-y-1">
                  {[...recommended].sort((a, b) => (a.coachName || "").localeCompare(b.coachName || "")).map(t => {
                    const latestObs = observations
                      .filter(o => o.status !== "draft" && o.coachId === t.coachId && cnEq(o.courseNumber, t.courseNumber))
                      .sort((a, b) => new Date(b.date) - new Date(a.date))[0];
                    return (
                      <li key={t.id} className="text-sm text-slate-700">
                        {latestObs
                          ? <button onClick={() => onViewReport(latestObs.id)} className="underline decoration-dotted hover:text-sky-700">{t.coachName}</button>
                          : t.coachName}
                        {t.recommendNextLevelNotes && <span className="text-xs text-slate-500"> — {t.recommendNextLevelNotes}</span>}
                      </li>
                    );
                  })}
                </ul>
              </div>
            );
          })()}
          <p className="text-xs text-slate-500">Outstanding checklist items can be ticked off directly here. Progress Tracking is shown per block — open the coach's own card in Coaches Progress to change it.</p>
          <div className="space-y-3 max-h-[65vh] overflow-y-auto pr-1">
            {[...group.records].sort((a, b) => (a.coachName || "").localeCompare(b.coachName || "")).map(t => {
              const cardCoach = coaches.find(c => c.id === t.coachId);
              const items = courseworkItems(t, cardCoach?.topics, t.team);
              const outstanding = items.filter(i => !i.done);
              const blockOpts = blockOptionsForTask(t);
              const statuses = t.blockStatuses || {};
              return (
                <div key={t.id} className="border border-slate-200 rounded-lg p-3">
                  <div className="flex items-center justify-between gap-2 mb-2">
                    <p className="text-sm font-semibold text-slate-800">{t.coachName}</p>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="text-xs text-slate-500">Attendance {t.attendancePercent}%</span>
                      {outstanding.length > 0 && (
                        <button onClick={() => handleSaveOutstandingPdf(t, cardCoach)} disabled={savingOutstandingPdfId === t.id}
                          className="flex items-center gap-1 text-xs font-semibold text-orange-700 border border-orange-300 px-2 py-1 rounded-lg hover:bg-orange-50 disabled:opacity-50 whitespace-nowrap">
                          <FileText className="w-3 h-3" /> {savingOutstandingPdfId === t.id ? "Saving..." : "Download PDF"}
                        </button>
                      )}
                    </div>
                  </div>
                  {outstanding.length === 0 ? (
                    <p className="text-xs text-emerald-600 font-medium mb-2">All coursework completed.</p>
                  ) : (
                    <div className="space-y-1 mb-2">
                      <p className="text-[10px] font-bold uppercase tracking-wide text-slate-500">Outstanding ({outstanding.length})</p>
                      {outstanding.map((item, i) => {
                        const isNyc = item.outcome === "Not Yet Competent";
                        return (
                          <label key={i} className={`flex items-center gap-2 text-xs ${isNyc ? "text-red-500" : "text-slate-600 cursor-pointer"}`}>
                            <input type="checkbox" checked={false} disabled={isNyc} onChange={() => toggleCourseworkItemForTask(t, item.label)}
                              className="rounded border-slate-300 disabled:opacity-40 disabled:cursor-not-allowed" />
                            <span><ItemObsLink observations={observations} record={t} label={item.label} text={item.display} onViewReport={onViewReport} onEditDraft={onEditDraft} />{isNyc ? " — Not Yet Competent, needs re-observation" : ""}</span>
                          </label>
                        );
                      })}
                    </div>
                  )}
                  {blockOpts.length > 0 && (
                    <div>
                      <p className="text-[10px] font-bold uppercase tracking-wide text-slate-500 mb-1">Progress Tracking</p>
                      <div className="flex gap-1.5 flex-wrap">
                        {blockOpts.map(b => {
                          const s = normProgress(statuses[b]);
                          return (
                            <span key={b} className={`text-[10px] font-medium px-2 py-0.5 rounded-full border ${
                              !s ? "bg-slate-50 text-slate-300 border-slate-100"
                              : s === "Tracking Ahead" ? "bg-emerald-100 text-emerald-700 border-emerald-300"
                              : s === "Needs Assistance" ? "bg-red-100 text-red-700 border-red-300"
                              : "bg-amber-100 text-amber-700 border-amber-300"
                            }`}>
                              {b.replace("Block ", "B")}: {s || "not set"}{hasEngagement(t) && (t.blockEngagement || {})[b] !== undefined ? ` · Eng ${(t.blockEngagement || {})[b]}/3` : ""}
                            </span>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
          {progressAuthForTaskId && group.records.some(t => t.id === progressAuthForTaskId) && (
            <div className="border-t border-slate-200 pt-3 space-y-1.5">
              <p className="text-xs text-slate-600">Enter an admin name and PIN with access to this course to tick off items here.</p>
              <div className="flex gap-1.5">
                <input value={progressAuthName} onChange={e => { setProgressAuthName(e.target.value); setProgressAuthError(false); }} placeholder="Admin name"
                  className={`flex-1 border rounded-lg px-2.5 py-1.5 text-xs ${progressAuthError ? "border-red-400" : "border-slate-300"}`} />
                <input type="password" inputMode="numeric" maxLength={6} value={progressAuthPin}
                  onChange={e => { setProgressAuthPin(e.target.value.replace(/\D/g, "").slice(0, 6)); setProgressAuthError(false); }}
                  onKeyDown={e => { if (e.key === "Enter") handleProgressAuth(); }}
                  placeholder="PIN" className={`w-20 border rounded-lg px-2.5 py-1.5 text-xs text-center tracking-widest ${progressAuthError ? "border-red-400" : "border-slate-300"}`} />
                <button onClick={handleProgressAuth} className="text-xs font-semibold text-indigo-600 hover:text-indigo-700 whitespace-nowrap">Unlock</button>
              </div>
              {progressAuthError && <p className="text-[10px] text-red-600">Incorrect admin name or PIN, or no access to this course.</p>}
            </div>
          )}
        </div>
      </div>
    );
  }

  function renderTaskForm() {
    return (
      <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <p className="text-sm font-semibold text-slate-800">{editingId ? "Edit Record" : "New Record"}</p>
          <div className="flex gap-2">
            <button onClick={saveTask} disabled={!canSave()} title={saveBlocker() || undefined} className="bg-slate-900 text-white px-3 py-1.5 rounded-lg text-xs font-semibold disabled:bg-slate-300">
              {editingId ? "Save Changes" : "Save Record"}
            </button>
            <button onClick={resetForm} className="px-3 py-1.5 rounded-lg text-xs font-medium text-slate-500">Cancel</button>
          </div>
        </div>

        {saveBlocker() && (
          <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
            To save: {saveBlocker()}
          </p>
        )}

        <div>
          <label className="text-[10px] font-bold uppercase tracking-wide text-indigo-600 mb-1.5 block">Coach</label>
          {selectedCoach ? (
            <div className="flex items-center justify-between border border-slate-300 rounded-lg px-3 py-2.5 bg-slate-50">
              <p className="text-sm font-medium text-slate-800">{selectedCoach.name}</p>
              <button onClick={() => { setField("coachId", ""); setCoachSearchQuery(""); }} className="text-xs font-semibold text-indigo-600 hover:text-indigo-700">Change</button>
            </div>
          ) : (
            <div className="relative">
              <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                value={coachSearchQuery}
                onChange={e => { setCoachSearchQuery(e.target.value); setCoachDropdownOpen(true); }}
                onFocus={() => setCoachDropdownOpen(true)}
                onBlur={() => {
                  // A full name typed out and tabbed away from counts as picking that coach.
                  const typed = coachSearchQuery.trim().toLowerCase();
                  const exact = typed ? coaches.filter(c => c.name.trim().toLowerCase() === typed) : [];
                  if (exact.length === 1) { setField("coachId", exact[0].id); setCoachSearchQuery(exact[0].name); }
                  setTimeout(() => setCoachDropdownOpen(false), 150);
                }}
                placeholder="Search for a coach by name..."
                className="w-full border border-slate-300 rounded-lg pl-9 pr-3 py-2.5 text-sm"
              />
              {coachDropdownOpen && coachSearchQuery.trim() && (
                <div className="absolute z-20 mt-1 w-full bg-white border border-slate-200 rounded-lg shadow-md max-h-56 overflow-y-auto">
                  {(() => {
                    const q = coachSearchQuery.trim().toLowerCase();
                    const matches = [...coaches]
                      .sort((a, b) => a.name.localeCompare(b.name))
                      .filter(c => c.name.toLowerCase().split(/\s+/).some(part => part.includes(q)));
                    if (matches.length === 0) {
                      return <p className="px-3 py-2.5 text-sm text-slate-500">No coaches match "{coachSearchQuery}".</p>;
                    }
                    return matches.map(c => (
                      <button key={c.id} onMouseDown={() => { setField("coachId", c.id); setCoachSearchQuery(c.name); setCoachDropdownOpen(false); }}
                        className="w-full text-left px-3 py-2 hover:bg-slate-50 text-sm border-b border-slate-50 last:border-0">
                        <span className="font-medium text-slate-800">{c.name}</span>
                        {c.club && <span className="text-xs text-slate-500 ml-1.5">({c.club})</span>}
                      </button>
                    ));
                  })()}
                </div>
              )}
            </div>
          )}
        </div>

        {idpHasContent(selectedCoach?.idp) && (
          <div className="rounded-lg border border-sky-200 bg-sky-50 p-3">
            <p className="text-xs font-semibold text-sky-800 mb-1.5">IDP Snapshot — {selectedCoach.name}</p>
            {selectedCoach.idp.strengths && <p className="text-xs text-slate-600 whitespace-pre-wrap mb-1"><strong className="underline">Strengths:</strong> {selectedCoach.idp.strengths}</p>}
            {selectedCoach.idp.performanceGap && <p className="text-xs text-slate-600 whitespace-pre-wrap mb-1"><strong className="underline">Performance Gap:</strong> {selectedCoach.idp.performanceGap}</p>}
            {selectedCoach.idp.goalsPlan && <p className="text-xs text-slate-600 whitespace-pre-wrap"><strong className="underline">Goals/Plan:</strong> {selectedCoach.idp.goalsPlan}</p>}
            <CoachOwnAnswers idp={selectedCoach.idp} />
            <CetIdpNotes idp={selectedCoach.idp} />
          </div>
        )}

        <div className="grid sm:grid-cols-2 gap-3">
          <div>
            <label className="text-xs font-medium text-slate-500 mb-1.5 block">Course</label>
            <select value={form.courseOption} onChange={e => handleCourseOptionChange(e.target.value)} className="w-full border border-slate-300 rounded-lg px-3 py-2.5 text-sm bg-white">
              <option value="">Select from Course Library...</option>
              {courses.filter(c => form.memberFederation === "FA" || !isADiploma(c.title)).map(c => <option key={c.id} value={c.id}>{c.title}</option>)}
              <option value="__other__">Other (type your own)</option>
            </select>
            {form.courseOption === "__other__" && (
              <input value={form.courseTitle} onChange={e => setField("courseTitle", e.target.value)} placeholder="Custom course / qualification name"
                className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm mt-2" />
            )}
          </div>
          <div>
            <label className="text-xs font-medium text-slate-500 mb-1.5 block">Course Number / Name (optional)</label>
            <input value={form.courseNumber} onChange={e => setField("courseNumber", e.target.value)} placeholder="e.g. 165 or '27 Queensland"
              className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm" />
          </div>
          <div>
            <label className="text-xs font-medium text-slate-500 mb-1.5 block">Member Federation</label>
            <select value={form.memberFederation} onChange={e => setField("memberFederation", e.target.value)} className="w-full border border-slate-300 rounded-lg px-3 py-2.5 text-sm bg-white">
              {MEMBER_FEDERATIONS.map(mf => <option key={mf.key} value={mf.key}>{mf.label}</option>)}
            </select>
          </div>
        </div>

        <div className="grid sm:grid-cols-2 gap-3">
          <div>
            <label className="text-xs font-medium text-slate-500 mb-1.5 block">Attendance %</label>
            <div className="flex items-center border border-slate-300 rounded-lg px-3 py-2 bg-white">
              <input type="number" min="0" max="100" value={form.attendancePercent}
                onChange={e => setField("attendancePercent", e.target.value)} placeholder="e.g. 85"
                className="w-full text-sm outline-none" />
              <span className="text-sm text-slate-500">%</span>
            </div>
          </div>
          <div>
            <label className="text-xs font-medium text-slate-500 mb-1.5 block">Online Modules %</label>
            <div className="flex items-center border border-slate-300 rounded-lg px-3 py-2 bg-white">
              <input type="number" min="0" max="100" value={form.onlineModulesPercent}
                onChange={e => setField("onlineModulesPercent", e.target.value)} placeholder="e.g. 100"
                className="w-full text-sm outline-none" />
              <span className="text-sm text-slate-500">%</span>
            </div>
          </div>
        </div>
        <div>
          <label className="text-xs font-medium text-slate-500 mb-1.5 block">Current Checkpoint</label>
          <input value={form.checkpoint} onChange={e => setField("checkpoint", e.target.value)} placeholder="e.g. Completed Block 2 theory, awaiting practical"
            className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm" />
        </div>

        <label className="flex items-center gap-2 text-sm font-semibold text-indigo-700 cursor-pointer border-t border-slate-100 pt-3" title="Ticks every coursework item below (not Online Modules %)">
          <input type="checkbox" checked={courseworkTickState(form).allTicked} onChange={toggleAllCoursework} className="rounded border-slate-300" />
          Tick all coursework
        </label>
        {!isADiploma(form.courseTitle) && (
        <label className="flex items-center gap-2 text-sm text-slate-700 cursor-pointer pt-1">
          <input type="checkbox" checked={!!form.formativeAssessmentDone} onChange={() => setField("formativeAssessmentDone", !form.formativeAssessmentDone)} className="rounded border-slate-300" />
          Formative Assessment (in course) Completed
        </label>
        )}

        <div>
          <label className="text-xs font-medium text-slate-500 mb-1.5 block">Video Link</label>
          <input value={form.videoLink} onChange={e => setField("videoLink", e.target.value)} placeholder="Paste a video URL (e.g. resubmission recording)"
            className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm" />
        </div>

        {isCDiploma(form.courseTitle) ? (
          <div className="border-t border-slate-100 pt-3">
            <p className="text-sm font-semibold text-slate-800 mb-2">Coursework</p>
            <p className="text-xs text-slate-500 mb-2">C Diploma coursework is attendance plus a single practical session — no session plans or other milestones required.</p>
            <div className="mb-3">
              <label className="text-xs font-medium text-slate-500 mb-1.5 block">Session Activity</label>
              <p className="text-xs text-slate-500 mb-1.5">Defaults from the CSV import's Session Activity column — tap a preset or type your own to amend it.</p>
              <div className="flex gap-1.5 flex-wrap mb-1.5">
                {C_DIP_SESSION_TOPICS.map(t => (
                  <button key={t} type="button" onClick={() => setField("team", t)}
                    className={`text-xs font-medium px-2.5 py-1 rounded-full border transition-colors ${
                      form.team === t ? "bg-indigo-50 text-indigo-700 border-indigo-200" : "bg-white text-slate-500 border-slate-200"
                    }`}>
                    {t}
                  </button>
                ))}
              </div>
              <input value={form.team} onChange={e => setField("team", e.target.value)}
                placeholder="e.g. Dribbling — or type your own"
                className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm" />
            </div>
            <label className="flex items-center justify-between gap-2 text-sm text-slate-700 cursor-pointer">
              <span>Practical Session</span>
              <span className="flex items-center gap-2">
                {form.practicalSessionOutcome && (
                  <span className={`text-xs font-semibold px-1.5 py-0.5 rounded-full ${outcomeBadgeClass(form.practicalSessionOutcome)}`}>Assessed: {form.practicalSessionOutcome}</span>
                )}
                <input type="checkbox" checked={form.practicalSessionDone} disabled={form.practicalSessionOutcome === "Not Yet Competent"}
                  onChange={() => setField("practicalSessionDone", !form.practicalSessionDone)}
                  className="rounded border-slate-300 disabled:opacity-40 disabled:cursor-not-allowed" />
              </span>
            </label>
            {form.practicalSessionOutcome === "Not Yet Competent" && (
              <>
                <p className="text-[10px] text-red-500 -mt-1">Not Yet Competent — needs a re-observation before this can be marked done.</p>
                <label className="flex items-center justify-between gap-2 text-xs text-slate-700 cursor-pointer">
                  <span>Practical Session (Reassessment)</span>
                  <input type="checkbox" checked={!!form.practicalReassessmentDone}
                    onChange={() => setField("practicalReassessmentDone", !form.practicalReassessmentDone)}
                    className="rounded border-slate-300" />
                </label>
              </>
            )}
            {!form.practicalSessionDone && (
              <input value={form.courseworkNotes?.["Practical Session"] || ""} onChange={e => setCourseworkNote("Practical Session", e.target.value)}
                placeholder="Short note (optional)..." maxLength={140}
                className="w-full border border-slate-200 rounded-md px-2 py-1 text-xs text-slate-600 mt-1" />
            )}
          </div>
        ) : (isBDiploma(form.courseTitle) || isADiploma(form.courseTitle)) ? (
          <>
            <div className="border-t border-slate-100 pt-3">
              <p className="text-sm font-semibold text-slate-800 mb-2">{usesNewLabels(form) ? "Sessions" : "Session Plans"}</p>
              {!selectedCoach || !(selectedCoach.topics && selectedCoach.topics.length) ? (
                <p className="text-xs text-slate-500">No session topics on file for this coach — add them via Coaches &amp; CETs (Add Coach or Bulk Upload → Topics column), or import a coursework CSV with topic columns mapped.</p>
              ) : (
                <div className="space-y-1.5">
                  {selectedCoach.topics.slice(0, 4).map(topic => {
                    const isNyc = form.sessionPlansOutcomes?.[topic] === "Not Yet Competent";
                    return (
                    <div key={topic}>
                      <label className="flex items-center justify-between gap-2 text-sm text-slate-700 cursor-pointer">
                        <span className="flex items-center gap-1.5 flex-wrap">
                          <ItemObsLink observations={observations} record={form} label={topic} text={newLabelDisplay(form, topic, (selectedCoach?.topics || []).slice(0, 4))} onViewReport={onViewReport} onEditDraft={onEditDraft} />
                          {isTopicSuggestedByGap(topic, idpGapText(selectedCoach?.idp)) && (
                            <span className="text-[10px] font-semibold text-amber-700 bg-amber-100 px-1.5 py-0.5 rounded-full">Suggested focus</span>
                          )}
                        </span>
                        <span className="flex items-center gap-2">
                          {form.sessionPlansOutcomes?.[topic] && (
                            <span className={`text-xs font-semibold px-1.5 py-0.5 rounded-full ${outcomeBadgeClass(form.sessionPlansOutcomes[topic])}`}>Assessed: {form.sessionPlansOutcomes[topic]}</span>
                          )}
                          <input type="checkbox" checked={!!form.sessionPlansDone?.[topic]} disabled={isNyc} onChange={() => toggleSessionPlanTopic(topic)}
                            className="rounded border-slate-300 disabled:opacity-40 disabled:cursor-not-allowed" />
                        </span>
                      </label>
                      {isNyc && (
                        <>
                          <p className="text-[10px] text-red-500 mt-0.5">Not Yet Competent — needs a re-observation before this can be marked done.</p>
                          <label className="flex items-center justify-between gap-2 text-xs text-slate-700 cursor-pointer">
                            <span>{reassessNode(newLabelDisplay(form, topic + REASSESSMENT_SUFFIX, (selectedCoach?.topics || []).slice(0, 4)))}</span>
                            <input type="checkbox" checked={!!form.sessionPlansReassessmentDone?.[topic]}
                              onChange={() => toggleSessionPlanReassessment(topic)}
                              className="rounded border-slate-300" />
                          </label>
                        </>
                      )}
                      {!form.sessionPlansDone?.[topic] && (
                        <input value={form.courseworkNotes?.[topic] || ""} onChange={e => setCourseworkNote(topic, e.target.value)}
                          placeholder="Short note (optional)..." maxLength={140}
                          className="w-full border border-slate-200 rounded-md px-2 py-1 text-xs text-slate-600 mt-1" />
                      )}
                    </div>
                    );
                  })}
                </div>
              )}
            </div>

            {!form.sheetDriven && (
            <div className="border-t border-slate-100 pt-3 space-y-2">
              <p className="text-sm font-semibold text-slate-800 mb-1">Coursework</p>
              {[
                ...(isADiploma(form.courseTitle)
                  ? diplomaBlocksFor(form.courseTitle, form).map(b => ({
                      label: assessmentObsLabelFor(b), key: "assessmentObsBlocks:" + b,
                      get: () => assessmentObsBlockDone(form, b),
                      set: () => setForm(prev => ({ ...prev, assessmentObsBlocks: { ...(prev.assessmentObsBlocks || {}), [b]: !assessmentObsBlockDone(prev, b) }, ...(b === DIPLOMA_BLOCK_OPTIONS_A[0] ? { assessmentObservationDone: false } : {}) })),
                    }))
                  : hasAssessmentObs(form) ? [{ label: ASSESSMENT_OBS_LABEL, key: "assessmentObservationDone", get: () => assessmentObsDone(form), set: () => {}, readOnly: true }] : []),
                { label: "Goalscoring Presentation", key: "goalscoringPresentationDone", extra: form.team ? <span className="text-xs text-slate-500">({form.team})</span> : null },
                { label: "Game Plan", key: "gamePlanDone" },
                { label: "Analysis Session Plan", key: "analysisSessionPlanDone" },
                { label: "Annual (Yearly) Plan", key: "annualPlanDone" },
                ...(isBDiploma(form.courseTitle) ? [{ label: "25 Min Coaching Session (Candidate Folder, Block 2→3)", key: "coachingSession25MinDone" }] : []),
              ].map(item => (
                <div key={item.key}>
                  <label className="flex items-center justify-between gap-2 text-sm text-slate-700 cursor-pointer">
                    <span>{newLabelDisplay(form, item.label, [])}</span>
                    <span className="flex items-center gap-2">
                      {item.extra}
                      <input type="checkbox" checked={item.get ? item.get() : form[item.key]} disabled={!!item.readOnly} title={item.readOnly ? "Passed automatically by a submitted observation deemed competent" : undefined} onChange={() => item.set ? item.set() : setField(item.key, !form[item.key])} className="rounded border-slate-300 disabled:opacity-60" />
                    </span>
                  </label>
                  {!(item.get ? item.get() : form[item.key]) && (
                    <input value={form.courseworkNotes?.[item.label] || ""} onChange={e => setCourseworkNote(item.label, e.target.value)}
                      placeholder="Short note (optional)..." maxLength={140}
                      className="w-full border border-slate-200 rounded-md px-2 py-1 text-xs text-slate-600 mt-1" />
                  )}
                </div>
              ))}
              <div>
                <label className="flex items-center justify-between gap-2 text-sm text-slate-700 cursor-pointer">
                  <span>6WC (6 Week Cycle)</span>
                  <input type="checkbox" checked={form.sixWeekCycleDone} onChange={toggleSixWeekCycle} className="rounded border-slate-300" />
                </label>
                {!form.sixWeekCycleDone && (
                  <input value={form.courseworkNotes?.["6WC (6 Week Cycle)"] || ""} onChange={e => setCourseworkNote("6WC (6 Week Cycle)", e.target.value)}
                    placeholder="Short note (optional)..." maxLength={140}
                    className="w-full border border-slate-200 rounded-md px-2 py-1 text-xs text-slate-600 mt-1" />
                )}
              </div>
              <label className={`flex items-center justify-between gap-2 text-sm pl-5 ${form.sixWeekCycleDone ? "text-slate-700 cursor-pointer" : "text-slate-300 cursor-not-allowed"}`}>
                <span>with FC (football conditioning) details</span>
                <input type="checkbox" checked={form.fcDetailsDone} disabled={!form.sixWeekCycleDone}
                  onChange={() => setField("fcDetailsDone", !form.fcDetailsDone)}
                  className="rounded border-slate-300 disabled:opacity-40 disabled:cursor-not-allowed" />
              </label>
              {form.sixWeekCycleDone && !form.fcDetailsDone && (
                <input value={form.courseworkNotes?.["with FC (football conditioning) details"] || ""} onChange={e => setCourseworkNote("with FC (football conditioning) details", e.target.value)}
                  placeholder="Short note (optional)..." maxLength={140}
                  className="w-full border border-slate-200 rounded-md px-2 py-1 text-xs text-slate-600 mt-1 ml-5" />
              )}
            </div>
            )}
          </>
        ) : null}

        {form.sheetDriven && (form.customItems || []).length > 0 && (
          <div className="border-t border-slate-100 pt-3 space-y-2">
            <p className="text-sm font-semibold text-slate-800 mb-1">Course Items</p>
            {form.customItems.map(ci => (
              <div key={ci.label}>
              <label className="flex items-center justify-between gap-2 text-sm text-slate-700 cursor-pointer">
                <span>{ci.label}</span>
                <input type="checkbox" checked={!!ci.done}
                  onChange={() => setForm(prev => ({ ...prev, customItems: prev.customItems.map(x => x.label === ci.label ? { ...x, done: !x.done } : x) }))}
                  className="rounded border-slate-300" />
              </label>
              {!ci.done && (
                <input value={form.courseworkNotes?.[ci.label] || ""} onChange={e => setCourseworkNote(ci.label, e.target.value)}
                  placeholder="Short note (optional)..." maxLength={140}
                  className="w-full border border-slate-200 rounded-md px-2 py-1 text-xs text-slate-600 mt-1" />
              )}
              </div>
            ))}
          </div>
        )}

        {(() => {
          const { done, total } = courseworkProgress(form, selectedCoach?.topics);
          return total > 0 ? (
            <div className="space-y-2">
              <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 flex items-center justify-between">
                <p className="text-xs font-medium text-slate-600">Coursework progress</p>
                <p className="text-xs font-bold text-slate-800">{done} of {total} completed</p>
              </div>
              {done === total && (
                <div className="rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-2 text-center">
                  <p className="text-sm font-semibold text-emerald-700">All coursework completed</p>
                </div>
              )}
            </div>
          ) : null;
        })()}

        <div className="flex gap-2">
          <button onClick={saveTask} disabled={!canSave()} className="bg-slate-900 text-white px-4 py-2 rounded-lg text-sm font-semibold disabled:bg-slate-300">
            {editingId ? "Save Changes" : "Save Record"}
          </button>
          <button onClick={resetForm} className="px-4 py-2 rounded-lg text-sm font-medium text-slate-500">Cancel</button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {courseReportNumber && renderCourseReport()}
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div>
          <h2 className="text-xl font-bold text-slate-900">Coaches Progress</h2>
          <p className="text-sm text-slate-500">Track attendance and coursework completion per coach, per course.</p>
        </div>
        <div className="flex gap-2">
          <button onClick={downloadCompletedTasksCsv} disabled={completedTasks.length === 0}
            className="flex items-center gap-1.5 text-sm font-semibold text-slate-700 border border-slate-300 px-3 py-2 rounded-lg hover:bg-slate-100 disabled:opacity-40 disabled:hover:bg-white">
            <FileText className="w-4 h-4" /> Download CSV
          </button>
          <button onClick={() => { setShowCourseworkUpload(s => !s); setShowForm(false); }}
            className="flex items-center gap-1.5 text-sm font-semibold text-slate-700 border border-slate-300 px-3 py-2 rounded-lg hover:bg-slate-100">
            <Upload className="w-4 h-4" /> Import Coursework CSV
          </button>
          <button onClick={openAddForm} className="flex items-center gap-1.5 text-sm font-semibold text-slate-700 border border-slate-300 px-3 py-2 rounded-lg hover:bg-slate-100">
            <Plus className="w-4 h-4" /> {showForm && !editingId ? "Close" : "Add Record"}
          </button>
          {duplicateTaskGroups.length > 0 && (
            <button onClick={() => setShowDupTasks(s => !s)} className="flex items-center gap-1.5 text-sm font-semibold text-amber-700 border border-amber-300 px-3 py-2 rounded-lg hover:bg-amber-50">
              <AlertCircle className="w-4 h-4" /> {duplicateTaskGroups.length} Duplicate Record{duplicateTaskGroups.length === 1 ? "" : "s"}
            </button>
          )}
          {findNycInconsistencies().length > 0 && (
            <button onClick={() => setShowNycRepair(s => !s)} className="flex items-center gap-1.5 text-sm font-semibold text-red-700 border border-red-300 px-3 py-2 rounded-lg hover:bg-red-50">
              <AlertCircle className="w-4 h-4" /> {findNycInconsistencies().length} Not Yet Competent Marked Done
            </button>
          )}
        </div>
      </div>

      {showNycRepair && (() => {
        const affected = findNycInconsistencies();
        if (affected.length === 0) return null;
        const byCoach = {};
        affected.forEach(a => { if (!byCoach[a.taskId]) byCoach[a.taskId] = { coachName: a.coachName, labels: [] }; byCoach[a.taskId].labels.push(a.label); });
        return (
          <div className="bg-red-50 border border-red-200 rounded-xl p-4 space-y-3">
            <p className="text-sm font-semibold text-red-900">Not Yet Competent Items Marked Done</p>
            <p className="text-xs text-red-700">
              An older bug (now fixed) could leave a checklist item ticked as done even when its observation outcome was Not Yet Competent. These items are now locked from being ticked further, but
              their existing "done" state was never corrected. This repairs it — each item below will be unticked, matching its actual outcome, and won't count toward that coach's completion total anymore.
            </p>
            <div className="space-y-1">
              {Object.values(byCoach).map((c, i) => (
                <p key={i} className="text-xs text-red-800"><span className="font-semibold">{c.coachName}</span>: {c.labels.join(", ")}</p>
              ))}
            </div>
            {!nycRepairAuthed ? (
              <div className="space-y-2 pt-1">
                <p className="text-xs text-red-700">Enter a Full Admin name and PIN to repair these.</p>
                <div className="grid sm:grid-cols-2 gap-2">
                  <input value={nycRepairAuthName} onChange={e => { setNycRepairAuthName(e.target.value); setNycRepairAuthError(false); }} placeholder="Admin name"
                    className={`border rounded-lg px-3 py-2 text-sm ${nycRepairAuthError ? "border-red-400" : "border-red-300"}`} />
                  <input type="password" inputMode="numeric" maxLength={6} value={nycRepairAuthPin}
                    onChange={e => { setNycRepairAuthPin(e.target.value.replace(/\D/g, "").slice(0, 6)); setNycRepairAuthError(false); }}
                    onKeyDown={e => { if (e.key === "Enter") handleNycRepairAuth(); }} placeholder="Admin PIN"
                    className={`border rounded-lg px-3 py-2 text-sm text-center tracking-widest ${nycRepairAuthError ? "border-red-400" : "border-red-300"}`} />
                </div>
                <button onClick={handleNycRepairAuth} className="bg-red-600 text-white px-4 py-2 rounded-lg text-sm font-semibold hover:bg-red-700">Unlock</button>
                {nycRepairAuthError && (
                  <p className="text-xs text-red-600">
                    {isLockedOut(adminLockouts, nycRepairAuthName)
                      ? `Too many incorrect attempts — locked for ${lockoutRemainingMinutes(adminLockouts, nycRepairAuthName)} more minute${lockoutRemainingMinutes(adminLockouts, nycRepairAuthName) === 1 ? "" : "s"}.`
                      : "Incorrect admin name or PIN, or not a Full Admin."}
                  </p>
                )}
              </div>
            ) : nycRepairDone > 0 ? (
              <p className="text-xs font-medium text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">Repaired {nycRepairDone} item{nycRepairDone === 1 ? "" : "s"}.</p>
            ) : (
              <button onClick={() => { const n = affected.length; repairNycInconsistencies(); setNycRepairDone(n); }}
                className="bg-red-600 text-white text-sm font-semibold px-4 py-2 rounded-lg hover:bg-red-700">
                Repair {affected.length} Item{affected.length === 1 ? "" : "s"} Now
              </button>
            )}
          </div>
        );
      })()}

      {showDupTasks && duplicateTaskGroups.length > 0 && (
        <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 space-y-3">
          <p className="text-sm font-semibold text-amber-900">Duplicate Coaches Progress Records</p>
          <p className="text-xs text-amber-700">Same coach, same course number, showing up as more than one record — usually from importing the same roster twice. Merging keeps the higher attendance/online modules %, and combines every completed checklist item across the duplicates.</p>

          {!dupTaskAuthed ? (
            <div className="space-y-2 pt-1">
              <p className="text-xs text-amber-700">Enter an admin name and PIN to merge duplicates.</p>
              <div className="grid sm:grid-cols-2 gap-2">
                <input value={dupTaskAuthName} onChange={e => { setDupTaskAuthName(e.target.value); setDupTaskAuthError(false); }} placeholder="Admin name"
                  className={`border rounded-lg px-3 py-2 text-sm ${dupTaskAuthError ? "border-red-400" : "border-amber-300"}`} />
                <input type="password" inputMode="numeric" maxLength={6} value={dupTaskAuthPin}
                  onChange={e => { setDupTaskAuthPin(e.target.value.replace(/\D/g, "").slice(0, 6)); setDupTaskAuthError(false); }} placeholder="Admin PIN"
                    onKeyDown={e => { if (e.key === "Enter") handleDupTaskAuth(); }}
                  className={`border rounded-lg px-3 py-2 text-sm text-center tracking-widest ${dupTaskAuthError ? "border-red-400" : "border-amber-300"}`} />
              </div>
              <button onClick={handleDupTaskAuth} className="bg-amber-600 text-white px-4 py-2 rounded-lg text-sm font-semibold hover:bg-amber-700">Unlock</button>
              {dupTaskAuthError && (
                <p className="text-xs text-red-600">
                  {isLockedOut(adminLockouts, dupTaskAuthName)
                    ? `Too many incorrect attempts — locked for ${lockoutRemainingMinutes(adminLockouts, dupTaskAuthName)} more minute${lockoutRemainingMinutes(adminLockouts, dupTaskAuthName) === 1 ? "" : "s"}.`
                    : "Incorrect admin name or PIN."}
                </p>
              )}
              {dupTaskScopeError && <p className="text-xs text-red-600">{dupTaskScopeError}</p>}
            </div>
          ) : (
            <div className="space-y-2">
              {dupTaskResultMsg && <p className="text-xs font-medium text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">{dupTaskResultMsg}</p>}
              {duplicateTaskGroups.map(group => {
                const groupKey = group.map(t => t.id).join(",");
                return (
                  <div key={groupKey} className="bg-white rounded-lg border border-amber-200 p-3">
                    <div className="flex items-center justify-between gap-3 mb-2">
                      <p className="text-sm font-semibold text-slate-800">{group[0].coachName} <span className="text-xs font-normal text-slate-500">#{group[0].courseNumber} · {group.length} records</span></p>
                      <button onClick={() => mergeTaskGroup(group)} disabled={mergingTaskKey === groupKey}
                        className="flex items-center gap-1.5 text-xs font-semibold text-white bg-amber-600 px-3 py-1.5 rounded-lg hover:bg-amber-700 disabled:bg-slate-300 whitespace-nowrap">
                        {mergingTaskKey === groupKey ? "Merging..." : "Merge into One"}
                      </button>
                    </div>
                    <div className="grid sm:grid-cols-2 gap-2">
                      {group.map(t => (
                        <div key={t.id} className="text-xs text-slate-500 bg-slate-50 rounded-md px-2.5 py-1.5">
                          Attendance {t.attendancePercent}% · Online Modules {t.onlineModulesPercent || 0}%
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {showCourseworkUpload && (
        <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
          <p className="text-sm font-semibold text-slate-800">Import Diploma Coursework Attendance</p>
          <div>
            <label className="text-xs font-medium text-slate-500 mb-1.5 block">Diploma level</label>
            <div className="grid grid-cols-3 gap-3">
              <button onClick={() => selectDiplomaType("A")} type="button"
                className={`text-left p-3 rounded-lg border-2 transition-colors ${courseworkDiplomaType === "A" ? "border-slate-900 bg-slate-50" : "border-slate-200"}`}>
                <p className="text-sm font-semibold text-slate-800">A Diploma</p>
                <p className="text-xs text-slate-500">Full coursework: session plans + 6 milestone items, 3 blocks</p>
              </button>
              <button onClick={() => selectDiplomaType("B")} type="button"
                className={`text-left p-3 rounded-lg border-2 transition-colors ${courseworkDiplomaType === "B" ? "border-slate-900 bg-slate-50" : "border-slate-200"}`}>
                <p className="text-sm font-semibold text-slate-800">B Diploma</p>
                <p className="text-xs text-slate-500">Full coursework: session plans + 6 milestone items</p>
              </button>
              <button onClick={() => selectDiplomaType("C")} type="button"
                className={`text-left p-3 rounded-lg border-2 transition-colors ${courseworkDiplomaType === "C" ? "border-slate-900 bg-slate-50" : "border-slate-200"}`}>
                <p className="text-sm font-semibold text-slate-800">C Diploma</p>
                <p className="text-xs text-slate-500">Attendance + practical session only</p>
              </button>
            </div>
          </div>
          <p className="text-xs text-slate-500">
            Upload the coursework CSV, then confirm which column holds the coach's name before generating the preview. Attendance % is
            calculated automatically: a cell counts as attended if it's "Y" or a three-digit block number — starting with 2 for A/B Diploma
            (out of a fixed 12 sessions for A Diploma, 9 for B Diploma) or starting with 1 for C Diploma (out of a fixed 4 sessions); blank or "N" counts as not attended.
            Coaches are matched by name against your roster, and anyone not already on file is added automatically.
          </p>
          <div className="grid sm:grid-cols-2 gap-3">
            <div>
              <label className="text-xs font-medium text-slate-500 mb-1.5 block">Course title</label>
              <input value={courseworkCourseTitle} onChange={e => setCourseworkCourseTitle(e.target.value)} onBlur={() => setCourseworkCourseTitle(tidyCourseText(courseworkCourseTitle))}
                placeholder="e.g. AFC/FA B Diploma" className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm" />
            </div>
            <div>
              <label className="text-xs font-medium text-slate-500 mb-1.5 block">Course Number / Name <span className="text-red-500">*</span></label>
              <input value={courseworkCourseNumber} onChange={e => setCourseworkCourseNumber(e.target.value)} onBlur={() => setCourseworkCourseNumber(tidyCourseText(courseworkCourseNumber))}
                placeholder="e.g. 236 or '27 Queensland" className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm" />
            </div>
            <div>
              <label className="text-xs font-medium text-slate-500 mb-1.5 block">Member Federation</label>
              <select value={courseworkMemberFederation} onChange={e => setCourseworkMemberFederation(e.target.value)} className="w-full border border-slate-300 rounded-lg px-3 py-2.5 text-sm bg-white">
                {MEMBER_FEDERATIONS.map(mf => <option key={mf.key} value={mf.key}>{mf.label}</option>)}
              </select>
            </div>
          </div>
          <input type="file" accept=".csv" onChange={handleCourseworkFile}
            className="block w-full text-sm text-slate-600 border border-slate-300 rounded-lg px-3 py-2 file:mr-3 file:py-1 file:px-3 file:rounded-md file:border-0 file:bg-slate-100 file:text-slate-700 file:text-sm" />
          {courseworkError && (
            <div className="bg-red-50 border border-red-200 text-red-700 text-sm rounded-lg px-3 py-2 flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" /> {courseworkError}
            </div>
          )}
          {courseworkHeaders && (
            <div className="rounded-lg border border-indigo-200 bg-indigo-50 p-3 space-y-3">
              <p className="text-xs font-semibold text-indigo-800">Confirm which columns are which — attendance days are detected automatically from date + session-number headers.</p>
              <div className="grid sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-medium text-slate-600 mb-1.5 block">Coach Name column</label>
                  <select value={courseworkNameHeader} onChange={e => { setCourseworkNameHeader(e.target.value); setCourseworkPreview(null); }}
                    className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm bg-white">
                    {courseworkFirstNameHeader && courseworkLastNameHeader && (
                      <option value="__firstlast__">{courseworkFirstNameHeader} + {courseworkLastNameHeader} (combined)</option>
                    )}
                    {courseworkHeaders.map(h => <option key={h} value={h}>{h}</option>)}
                  </select>
                  {courseworkNameHeader === "__firstlast__" && (
                    <p className="text-xs text-slate-500 mt-1">Combining {courseworkFirstNameHeader} and {courseworkLastNameHeader} into one full name.</p>
                  )}
                </div>
                <div>
                  <label className="text-xs font-medium text-slate-600 mb-1.5 block">Club / Team column (optional)</label>
                  <select value={courseworkClubHeader} onChange={e => { setCourseworkClubHeader(e.target.value); setCourseworkPreview(null); }}
                    className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm bg-white">
                    <option value="">None</option>
                    {courseworkHeaders.filter(h => h !== courseworkNameHeader).map(h => <option key={h} value={h}>{h}</option>)}
                  </select>
                </div>
                <div>
                  <label className="text-xs font-medium text-slate-600 mb-1.5 block">FA Number column (optional)</label>
                  <select value={courseworkFaHeader} onChange={e => { setCourseworkFaHeader(e.target.value); setCourseworkPreview(null); }}
                    className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm bg-white">
                    <option value="">None</option>
                    {courseworkHeaders.filter(h => h !== courseworkNameHeader).map(h => <option key={h} value={h}>{h}</option>)}
                  </select>
                </div>
                <div>
                  <label className="text-xs font-medium text-slate-600 mb-1.5 block">CET / Tutor column (optional)</label>
                  <select value={courseworkCetHeader} onChange={e => { setCourseworkCetHeader(e.target.value); setCourseworkPreview(null); }}
                    className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm bg-white">
                    <option value="">None</option>
                    {courseworkHeaders.filter(h => h !== courseworkNameHeader).map(h => <option key={h} value={h}>{h}</option>)}
                  </select>
                  <p className="text-xs text-slate-500 mt-1">Used to propose the assigned CET at the top of the dropdown in New Observation.</p>
                </div>
                <div>
                  <label className="text-xs font-medium text-slate-600 mb-1.5 block">
                    {courseworkDiplomaType === "C" ? "Session Activity column (optional)" : "Goalscoring Presentation (team) column (optional)"}
                  </label>
                  <select value={courseworkGoalscoringHeader} onChange={e => { setCourseworkGoalscoringHeader(e.target.value); setCourseworkPreview(null); }}
                    className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm bg-white">
                    <option value="">None</option>
                    {courseworkHeaders.filter(h => h !== courseworkNameHeader).map(h => <option key={h} value={h}>{h}</option>)}
                  </select>
                </div>
                <div>
                  <label className="text-xs font-medium text-slate-600 mb-1.5 block">Online Modules column (optional)</label>
                  <select value={courseworkOnlineModulesHeader} onChange={e => { setCourseworkOnlineModulesHeader(e.target.value); setCourseworkPreview(null); }}
                    className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm bg-white">
                    <option value="">None</option>
                    {courseworkHeaders.filter(h => h !== courseworkNameHeader).map(h => <option key={h} value={h}>{h}</option>)}
                  </select>
                  <p className="text-xs text-slate-500 mt-1">Accepts a % number (e.g. "75"), a fraction (e.g. "3/4"), or Y/N. Needs to reach 100% to count as complete.</p>
                </div>
              </div>
              {courseworkDiplomaType !== "C" && (
                <div>
                  <p className="text-xs font-medium text-slate-600 mb-1.5">{courseworkSheetDriven ? "Session Topic columns (optional — only those your sheet has)" : 'Session Topic columns (optional — leave as None to use "Session Topic 1–4")'}</p>
                  <div className="grid sm:grid-cols-2 gap-3">
                    {[0, 1, 2, 3].map(i => (
                      <div key={i}>
                        <label className="text-xs text-slate-500 mb-1 block">Session {i + 1} Topic column</label>
                        <select value={courseworkTopicHeaders[i]}
                          onChange={e => {
                            const next = [...courseworkTopicHeaders];
                            next[i] = e.target.value;
                            setCourseworkTopicHeaders(next);
                            setCourseworkPreview(null);
                          }}
                          className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm bg-white">
                          <option value="">None (use "Session Topic {i + 1}")</option>
                          {courseworkHeaders.filter(h => h !== courseworkNameHeader).map(h => <option key={h} value={h}>{h}</option>)}
                        </select>
                      </div>
                    ))}
                  </div>
                </div>
              )}
              {(() => {
                const candidateAttendanceHeaders = courseworkHeaders.filter(h =>
                  h !== courseworkNameHeader && h !== courseworkClubHeader && h !== courseworkFaHeader && !courseworkTopicHeaders.includes(h)
                );
                const detected = candidateAttendanceHeaders.filter(h => isDateColumnHeader(h, courseworkDiplomaType));
                return (
                  <p className="text-xs text-slate-500">
                    {detected.length > 0
                      ? `Detected ${detected.length} attendance day column${detected.length === 1 ? "" : "s"} automatically from the date + session-number headers.`
                      : 'No date-format attendance columns detected yet — expected headers like "12/07/2026 (3)".'}
                  </p>
                );
              })()}
              <div className="rounded-lg border border-slate-200 bg-white p-3 space-y-2">
                <p className="text-sm font-medium text-slate-700">Checklist columns</p>
                <div className="grid sm:grid-cols-2 gap-2">
                  {[
                    [false, "Original columns", "The standard fixed checklist (Goalscoring Presentation, Game Plan, Annual Plan, 6 Week Cycles, etc.)."],
                    [true, "Course specific (from the spreadsheet)", "The checklist is built from this sheet's columns. Only Name and the attendance dates are required; every other column left ticked below becomes a tick item titled with its header. Coaches already on the old checklist keep it."],
                  ].map(([val, title, desc]) => (
                    <label key={title} className={`flex items-start gap-2 rounded-lg border p-2 text-sm cursor-pointer ${courseworkSheetDriven === val ? "border-[#004890] bg-blue-50" : "border-slate-200"}`}>
                      <input type="radio" name="cw-checklist-mode" checked={courseworkSheetDriven === val} onChange={() => { setCourseworkSheetDriven(val); setCourseworkPreview(null); }} className="mt-0.5" />
                      <span className="font-medium text-slate-700">{title}<span className="block text-xs font-normal text-slate-500">{desc}</span></span>
                    </label>
                  ))}
                </div>
                {courseworkSheetDriven && (() => {
                  const used = new Set([courseworkNameHeader, courseworkFirstNameHeader, courseworkLastNameHeader, courseworkClubHeader, courseworkFaHeader, courseworkCetHeader, courseworkOnlineModulesHeader, ...courseworkTopicHeaders].filter(Boolean));
                  const extras = (courseworkHeaders || []).filter(h => h && h.trim() && !used.has(h) && !isDateColumnHeader(h, courseworkDiplomaType));
                  if (!extras.length) return <p className="text-xs text-slate-500">No extra columns — nothing to add as tick items.</p>;
                  return (
                    <div>
                      <p className="text-xs font-medium text-slate-600 mb-1">Extra columns to add as tick items (untick any to leave out):</p>
                      <div className="flex flex-wrap gap-x-4 gap-y-1">
                        {extras.map(h => (
                          <label key={h} className="flex items-center gap-1.5 text-xs text-slate-600 cursor-pointer">
                            <input type="checkbox" checked={!courseworkSkipHeaders.includes(h)}
                              onChange={() => { setCourseworkSkipHeaders(prev => prev.includes(h) ? prev.filter(x => x !== h) : [...prev, h]); setCourseworkPreview(null); }}
                              className="rounded border-slate-300" />
                            {h}
                          </label>
                        ))}
                      </div>
                    </div>
                  );
                })()}
              </div>
              <button onClick={generateCourseworkPreview} disabled={!courseworkNameHeader}
                className="bg-indigo-600 text-white px-4 py-2 rounded-lg text-sm font-semibold disabled:bg-slate-300">
                Generate Preview
              </button>
            </div>
          )}
          {courseworkPreview && (
            <div className="space-y-2">
              <p className="text-sm font-medium text-slate-700">
                Found {courseworkPreview.length} coach{courseworkPreview.length === 1 ? "" : "es"} in file (of {courseworkRawRows ? courseworkRawRows.length : courseworkPreview.length} rows read)
                {" · "}{courseworkPreview.filter(p => p.matchedCoach).length} already on your roster
                {" · "}{courseworkPreview.filter(p => !p.matchedCoach).length} will be added as new coaches
              </p>
              <p className="text-xs text-slate-500">Attendance columns used: {courseworkDetectedAttendanceHeaders.join(", ")}</p>
              {courseworkSheetDriven && (() => {
                const legacy = courseworkPreview.filter(p => {
                  const c = p.matchedCoach;
                  const t = c && completedTasks.find(x => x.coachId === c.id && cnEq(x.courseNumber, courseworkCourseNumber));
                  return t && !t.sheetDriven;
                }).length;
                const n = (courseworkPreview[0]?.customItems || []).length;
                return <p className="text-xs text-slate-500">{n} extra tick item{n === 1 ? "" : "s"} per coach{legacy ? ` · ${legacy} existing record${legacy === 1 ? "" : "s"} on the old checklist will keep it (attendance and online modules still update)` : ""}.</p>;
              })()}
              <div className="max-h-56 overflow-y-auto border border-slate-200 rounded-lg divide-y divide-slate-100">
                {courseworkPreview.map((p, i) => (
                  <div key={i} className="px-3 py-2 text-sm flex items-center justify-between gap-2">
                    <span className="flex items-center gap-2">
                      <span className="font-medium text-slate-800">{p.coachName}</span>
                      {!p.matchedCoach && <span className="text-xs font-medium bg-sky-100 text-sky-700 px-1.5 py-0.5 rounded-full">New coach</span>}
                      {p.cetName && <span className="text-xs font-medium bg-amber-50 text-amber-700 px-1.5 py-0.5 rounded-full">CET: <CetName name={p.cetName} /></span>}
                    </span>
                    <span className="text-xs text-slate-500 flex items-center gap-2">
                      <span>{p.attended}/{p.total} sessions · {p.pct}%</span>
                      {p.onlineModulesPct != null && <span>Online: {p.onlineModulesPct}%</span>}
                    </span>
                  </div>
                ))}
              </div>
              <div className="flex gap-2">
                <button onClick={confirmCourseworkImport}
                  className="bg-slate-900 text-white px-4 py-2 rounded-lg text-sm font-semibold">
                  Import Attendance for {courseworkPreview.length} Coach{courseworkPreview.length === 1 ? "" : "es"}
                </button>
                <button onClick={cancelCourseworkUpload} className="px-4 py-2 rounded-lg text-sm font-medium text-slate-500">Cancel</button>
              </div>
              {courseworkError && <p className="text-sm text-red-700 mt-2" role="alert">{courseworkError}</p>}
            </div>
          )}
        </div>
      )}

      {showForm && !editingId && renderTaskForm()}

      {completedTasks.length === 0 ? (
        <div className="bg-white rounded-xl border border-slate-200 p-8 text-center text-slate-500 text-sm">No records yet. Add attendance and coursework tracking for a coach above.</div>
      ) : (
        <>
          <div className="flex items-center gap-3 flex-wrap">
            <div className="relative flex-1 min-w-[220px]">
              <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
              <input value={searchQuery} onChange={e => setSearchQuery(e.target.value)} placeholder="Search by coach name..."
                className="w-full border border-slate-300 rounded-lg pl-9 pr-3 py-2.5 text-sm" />
            </div>
            <label className="flex items-center gap-1.5 text-sm font-medium text-slate-600 cursor-pointer shrink-0">
              <input type="checkbox" checked={incompleteOnly} onChange={() => setIncompleteOnly(v => !v)} className="rounded border-slate-300" />
              Show me just the incomplete ones
            </label>
          </div>
          {(() => {
            const recs = completedTasks
              .filter(t => t.recommendNextLevel && recommendationLabelFor(t.courseTitle) && sessionCanSeeRecord(session, t.courseNumber, t.memberFederation))
              .sort((a, b) => (a.coachName || "").localeCompare(b.coachName || ""));
            if (recs.length === 0) return null;
            const byLabel = {};
            recs.forEach(t => { (byLabel[recommendationLabelFor(t.courseTitle)] = byLabel[recommendationLabelFor(t.courseTitle)] || []).push(t); });
            return (
              <details className="rounded-xl border border-sky-200 bg-sky-50 p-3">
                <summary className="cursor-pointer text-sm font-bold text-sky-800">Recommended for the next level up ({recs.length})</summary>
                <div className="mt-2 space-y-3">
                  {Object.entries(byLabel).map(([label, list]) => (
                    <div key={label}>
                      <p className="text-xs font-bold uppercase tracking-wide text-sky-700 mb-1">{label} ({list.length})</p>
                      <ul className="space-y-1">
                        {list.map(t => {
                          const latestObs = (observations || [])
                            .filter(o => o.status !== "draft" && o.coachId === t.coachId && cnEq(o.courseNumber, t.courseNumber))
                            .sort((a, b) => new Date(b.date) - new Date(a.date))[0];
                          return (
                            <li key={t.id} className="text-sm text-slate-700">
                              {latestObs && onViewReport
                                ? <button onClick={() => onViewReport(latestObs.id)} className="underline decoration-dotted hover:text-sky-700 font-medium">{t.coachName}</button>
                                : <span className="font-medium">{t.coachName}</span>}
                              <span className="text-xs text-slate-500"> · {t.courseTitle}{t.courseNumber ? ` (#${t.courseNumber})` : ""}</span>
                              {t.recommendNextLevelNotes && <span className="text-xs text-slate-500"> — {t.recommendNextLevelNotes}</span>}
                            </li>
                          );
                        })}
                      </ul>
                    </div>
                  ))}
                </div>
              </details>
            );
          })()}
          {(() => {
            const q = searchQuery.trim().toLowerCase();
            const groups = groupTasksForDisplay(completedTasks).map(g => ({
              ...g,
              records: [...g.records].sort((a, b) => (a.coachName || "").localeCompare(b.coachName || ""))
                .filter(t => !q || (t.coachName || "").toLowerCase().split(/\s+/).some(part => part.includes(q)))
                .filter(t => !incompleteOnly || !isCoachFullyComplete(t, (coaches.find(c => c.id === t.coachId) || {}).topics)),
            })).filter(g => g.records.length > 0)
              .filter(g => sessionCanSeeRecord(session, g.courseNumber, dominantMfForGroup(g)));
            if (groups.length === 0) {
              return <div className="bg-white rounded-xl border border-slate-200 p-8 text-center text-slate-500 text-sm">{q ? `No records match "${searchQuery}".` : incompleteOnly ? "No incomplete records — everyone's done!" : "No records yet."}</div>;
            }
            // Course groups are nested under a Member Federation header — the
            // MF is read off whichever value is most common among a course
            // group's own records (they're usually all the same MF, but this
            // stays sensible even if a group is somehow mixed). Records from
            // before this field existed fall under "No Federation Assigned".
            const mfOrder = MEMBER_FEDERATIONS.map(mf => mf.key);
            const mfGroupsMap = {};
            groups.forEach(g => {
              const counts = {};
              g.records.forEach(t => { const k = t.memberFederation || ""; counts[k] = (counts[k] || 0) + 1; });
              const mfKey = Object.entries(counts).sort((a, b) => b[1] - a[1])[0]?.[0] || "";
              if (!mfGroupsMap[mfKey]) mfGroupsMap[mfKey] = [];
              mfGroupsMap[mfKey].push(g);
            });
            const mfGroups = Object.entries(mfGroupsMap)
              .map(([mfKey, courseGroups]) => ({
                mfKey,
                mfLabel: mfKey ? ((MEMBER_FEDERATIONS.find(m => m.key === mfKey) || {}).label || mfKey) : "No Federation Assigned",
                courseGroups,
                recordCount: courseGroups.reduce((sum, g) => sum + g.records.length, 0),
              }))
              .sort((a, b) => {
                if (!a.mfKey) return 1;
                if (!b.mfKey) return -1;
                return mfOrder.indexOf(a.mfKey) - mfOrder.indexOf(b.mfKey);
              });
            return (
              <div className="space-y-4">
                {mfGroups.map(mfg => {
                  const forcedOpen = !!q || incompleteOnly;
                  const mfCollapsed = forcedOpen ? collapsedMfs.has(mfg.mfKey || "none") : !expandedMfs.has(mfg.mfKey || "none");
                  return (
                    <div key={mfg.mfKey || "none"} className="space-y-3">
                      <button onClick={() => (forcedOpen ? setCollapsedMfs : setExpandedMfs)(prev => {
                        const next = new Set(prev);
                        const k = mfg.mfKey || "none";
                        next.has(k) ? next.delete(k) : next.add(k);
                        return next;
                      })} type="button"
                        style={{ borderLeftColor: memberFederationColor(mfg.mfKey) }}
                        className="w-full flex items-center gap-2 text-left bg-slate-100 hover:bg-slate-200 transition-colors rounded-lg px-4 py-2.5 border-l-4">
                        <ChevronRight className={`w-4 h-4 text-slate-500 transition-transform shrink-0 ${mfCollapsed ? "" : "rotate-90"}`} />
                        <p className="text-sm font-bold text-slate-800 flex-1">{mfg.mfLabel}</p>
                        <span className="text-xs font-semibold" style={{ color: memberFederationTextColor(mfg.mfKey) }}>{mfg.recordCount} record{mfg.recordCount === 1 ? "" : "s"}</span>
                      </button>
                      {!mfCollapsed && (
                <div className="space-y-3 pl-2">
                {mfg.courseGroups.map(g => {
                  const isCollapsed = forcedOpen ? collapsedCourses.has(g.courseNumber) : !expandedCourses.has(g.courseNumber);
                  const groupIds = g.records.map(t => t.id);
                  const groupAllSelected = groupIds.length > 0 && groupIds.every(id => selectedTaskIds.has(id));
                  const groupSomeSelected = groupIds.some(id => selectedTaskIds.has(id));
                  const groupSelectedCount = groupIds.filter(id => selectedTaskIds.has(id)).length;
                  return (
                    <div key={g.courseNumber || "none"} style={{ borderLeftColor: memberFederationColor(mfg.mfKey), borderLeftWidth: "4px" }} className="bg-white rounded-xl border border-slate-200 overflow-hidden">
                      <div className="w-full px-4 py-3 flex items-center justify-between gap-2 hover:bg-slate-50 transition-colors">
                        <button onClick={() => toggleCourseExpand(g.courseNumber)} type="button" className="flex-1 min-w-0 text-left flex items-center gap-2">
                          <ChevronRight className={`w-4 h-4 text-slate-300 transition-transform shrink-0 ${isCollapsed ? "" : "rotate-90"}`} />
                          <div className="min-w-0">
                            <p className="text-sm font-semibold text-slate-800 truncate">
                              {g.courseNumber ? `#${g.courseNumber} — ${g.courseTitle}` : g.courseTitle}
                            </p>
                            <p className="text-xs text-slate-500">{g.records.length} coach{g.records.length === 1 ? "" : "es"}</p>
                          </div>
                        </button>
                        <div className="flex items-center gap-2 shrink-0">
                          {groupSomeSelected && (
                            <button onClick={() => deleteSelectedInGroup(g.records)}
                              className="flex items-center gap-1 text-xs font-semibold text-red-600 border border-red-200 px-2.5 py-1.5 rounded-lg hover:bg-red-50">
                              <Trash2 className="w-3.5 h-3.5" /> Delete Selected ({groupSelectedCount})
                            </button>
                          )}
                          {g.courseNumber && canRenameCourses && (
                            <button type="button" onClick={(e) => { e.stopPropagation(); setRenameFor(g.courseNumber); setRenameValue(g.courseNumber); setRenameName(session.name || ""); setRenamePin(""); setRenameErr(""); }}
                              className="text-xs font-semibold text-slate-600 border border-slate-200 px-2.5 py-1.5 rounded-lg hover:bg-slate-50 whitespace-nowrap">
                              Rename
                            </button>
                          )}
                          {g.courseNumber && (isBDiploma(g.courseTitle) || isADiploma(g.courseTitle)) && (
                            <label onClick={e => e.stopPropagation()} className="flex items-center gap-1 text-xs text-slate-500 whitespace-nowrap cursor-pointer" title="Use the numbered checklist for this course: 'Presentation' and 'Session 1 – topic' to 'Session 4 – topic', instead of 'Goalscoring Presentation' and the plain topic names">
                              <input type="checkbox" checked={!!(newLabelCourses || {})[g.courseNumber]}
                                onChange={() => saveNewLabelCourses({ ...(newLabelCourses || {}), [g.courseNumber]: !(newLabelCourses || {})[g.courseNumber] })}
                                className="rounded border-slate-300" />
                              Numbered sessions
                            </label>
                          )}
                          {(() => {
                            if (!g.courseNumber) return null;
                            const isCDip = isCDiploma(g.courseTitle);
                            const groupBlockOpts = isCDip ? ["Course"] : diplomaBlocksFor(g.courseTitle, g.records);
                            if (groupBlockOpts.length === 0) return null;
                            const groupClosedBlocks = closedCourseBlocks[g.courseNumber] || [];
                            const nextBlockToClose = groupBlockOpts.find(b => !groupClosedBlocks.includes(b));
                            if (!nextBlockToClose) {
                              return (
                                <button onClick={(e) => { e.stopPropagation(); setCourseReportNumber(g.courseNumber); }}
                                  className="flex items-center gap-1 text-xs font-semibold text-violet-700 border border-violet-200 px-2.5 py-1.5 rounded-lg hover:bg-violet-50 whitespace-nowrap">
                                  <FileText className="w-3.5 h-3.5" /> Course Report
                                </button>
                              );
                            }
                            const isFinal = isCDip ? true : nextBlockToClose === groupBlockOpts[groupBlockOpts.length - 1];
                            const groupMf = (() => {
                              const counts = {};
                              g.records.forEach(t => { const k = t.memberFederation || ""; counts[k] = (counts[k] || 0) + 1; });
                              return Object.entries(counts).sort((a, b) => b[1] - a[1])[0]?.[0] || "";
                            })();
                            return (
                              <button onClick={(e) => { e.stopPropagation(); requestCloseBlock(g.courseNumber, groupMf, nextBlockToClose, isFinal); }}
                                className={`flex items-center gap-1 text-xs font-semibold px-2.5 py-1.5 rounded-lg whitespace-nowrap border ${
                                  isFinal ? "text-red-700 border-red-200 hover:bg-red-50" : "text-violet-700 border-violet-200 hover:bg-violet-50"
                                }`}>
                                <Lock className="w-3.5 h-3.5" /> {isCDip ? "Close Course" : isFinal ? `Close ${nextBlockToClose} & Course` : `Provisionally Close ${nextBlockToClose}`}
                              </button>
                            );
                          })()}
                          {g.records.some(t => t.sheetDriven && (t.customItems || []).length > 0) && (
                            <button type="button" onClick={e => { e.stopPropagation(); setColumnToRemove(null); setColumnsPanelCourse(columnsPanelCourse === (g.courseNumber || "none") ? null : (g.courseNumber || "none")); }}
                              className="text-xs font-semibold text-slate-600 border border-slate-200 px-2.5 py-1.5 rounded-lg hover:bg-slate-50 whitespace-nowrap">
                              Checklist columns
                            </button>
                          )}
                          <label onClick={e => e.stopPropagation()} className="flex items-center gap-1.5 text-xs font-medium text-slate-500 cursor-pointer whitespace-nowrap">
                            <input type="checkbox" checked={groupAllSelected} onChange={() => toggleSelectAllInGroup(g.records)} className="rounded border-slate-300" />
                            Select all
                          </label>
                        </div>
                      </div>
                      {columnsPanelCourse === (g.courseNumber || "none") && (() => {
                        const labels = [];
                        g.records.forEach(t => { if (t.sheetDriven) (t.customItems || []).forEach(ci => { if (!labels.includes(ci.label)) labels.push(ci.label); }); });
                        return (
                          <div className="px-4 pb-3">
                            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-2">
                              <p className="text-xs font-semibold text-slate-700">Checklist columns for this course</p>
                              <p className="text-xs text-slate-500">Remove a column from every coach on this course. Anything ticked under it is lost; re-importing the sheet brings it back.</p>
                              {labels.length === 0 ? <p className="text-xs text-slate-500">No columns left.</p> : (
                                <div className="flex flex-wrap gap-2">
                                  {labels.map(l => columnToRemove === l ? (
                                    <span key={l} className="flex items-center gap-2 text-xs bg-red-50 border border-red-200 rounded-full pl-3 pr-1 py-1 text-red-700">
                                      Remove “{l}”?
                                      <button type="button" onClick={() => removeCourseColumn(g.records, l)} className="font-semibold bg-red-600 text-white rounded-full px-2 py-0.5">Remove</button>
                                      <button type="button" onClick={() => setColumnToRemove(null)} className="px-1.5 py-0.5 text-slate-500">Cancel</button>
                                    </span>
                                  ) : (
                                    <span key={l} className="flex items-center gap-1 text-xs bg-white border border-slate-300 rounded-full pl-3 pr-1 py-1 text-slate-700">
                                      {l}
                                      <button type="button" aria-label={`Remove ${l}`} onClick={() => setColumnToRemove(l)} className="w-5 h-5 rounded-full hover:bg-slate-100 text-slate-500 leading-none">×</button>
                                    </span>
                                  ))}
                                </div>
                              )}
                            </div>
                          </div>
                        );
                      })()}
                      {groupSomeSelected && !g.courseNumber && (
                        <div className="px-4 pb-3 -mt-1">
                          <div className="rounded-lg border border-indigo-200 bg-indigo-50 p-2.5 flex items-center gap-2 flex-wrap">
                            <p className="text-xs text-indigo-800 font-medium">Set Course Number / Name for {groupSelectedCount} selected:</p>
                            <input value={bulkCourseNumberInputs[g.courseNumber || "none"] || ""}
                              onChange={e => setBulkCourseNumberInputs(prev => ({ ...prev, [g.courseNumber || "none"]: e.target.value }))}
                              placeholder="e.g. 236" className="border border-indigo-300 rounded-lg px-2.5 py-1.5 text-xs w-28 bg-white" />
                            <button onClick={() => applyBulkCourseNumber(g.courseNumber || "none", g.records)}
                              disabled={!(bulkCourseNumberInputs[g.courseNumber || "none"] || "").trim()}
                              className="text-xs font-semibold text-indigo-600 hover:text-indigo-700 disabled:text-slate-300 disabled:cursor-not-allowed">
                              Apply
                            </button>
                            <p className="text-xs text-indigo-500 w-full">This moves these records into that course's group and re-enables auto-fill in New Observation.</p>
                          </div>
                        </div>
                      )}
                      {renameFor && renameFor === g.courseNumber && (
                        <div className="px-4 pb-3 -mt-1">
                          <div className="rounded-lg border border-slate-200 bg-slate-50 p-2.5 space-y-2">
                            <p className="text-xs text-slate-700 font-medium">Rename this course. Candidates, observations, closed-course status and Course Admin / CET access all move to the new name.</p>
                            <input value={renameValue} onChange={e => setRenameValue(e.target.value)} placeholder="New Course Number / Name"
                              className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs bg-white" />
                            <div className="flex gap-1.5 flex-wrap">
                              <input value={renameName} onChange={e => setRenameName(e.target.value)} placeholder="Admin name"
                                className="flex-1 min-w-[8rem] border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs bg-white" />
                              <input type="password" inputMode="numeric" maxLength={6} value={renamePin} onChange={e => setRenamePin(e.target.value.replace(/\D/g, "").slice(0, 6))}
                                onKeyDown={e => { if (e.key === "Enter") submitRename(); }} placeholder="PIN"
                                className="w-20 border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs text-center tracking-widest bg-white" />
                              <button onClick={submitRename} disabled={renameBusy || !renameValue.trim() || !renamePin}
                                className="text-xs font-semibold text-indigo-600 hover:text-indigo-700 disabled:text-slate-300 whitespace-nowrap">{renameBusy ? "Renaming…" : "Rename"}</button>
                              <button onClick={() => setRenameFor(null)} className="text-xs text-slate-500 hover:text-slate-700 whitespace-nowrap">Cancel</button>
                            </div>
                            {renameErr && <p className="text-[10px] text-red-600">{renameErr}</p>}
                          </div>
                        </div>
                      )}
                      {groupCloseAuthFor && groupCloseAuthFor.courseNumber === g.courseNumber && (
                        <div className="px-4 pb-3 -mt-1">
                          <div className="rounded-lg border border-red-200 bg-red-50 p-2.5 space-y-1.5">
                            <p className="text-xs text-red-800 font-medium">
                              Enter an admin name and PIN with access to this course to {groupCloseAuthFor.isFinal ? `close ${groupCloseAuthFor.block} and the course` : `provisionally close ${groupCloseAuthFor.block}`}.
                            </p>
                            <div className="flex gap-1.5">
                              <input value={progressAuthName} onChange={e => { setProgressAuthName(e.target.value); setProgressAuthError(false); }} placeholder="Admin name"
                                className={`flex-1 border rounded-lg px-2.5 py-1.5 text-xs ${progressAuthError ? "border-red-400" : "border-red-300"}`} />
                              <input type="password" inputMode="numeric" maxLength={6} value={progressAuthPin}
                                onChange={e => { setProgressAuthPin(e.target.value.replace(/\D/g, "").slice(0, 6)); setProgressAuthError(false); }}
                                onKeyDown={e => { if (e.key === "Enter") handleProgressAuth(); }}
                                placeholder="PIN" className={`w-20 border rounded-lg px-2.5 py-1.5 text-xs text-center tracking-widest ${progressAuthError ? "border-red-400" : "border-red-300"}`} />
                              <button onClick={handleProgressAuth} className="text-xs font-semibold text-red-700 hover:text-red-800 whitespace-nowrap">Unlock</button>
                              <button onClick={() => setGroupCloseAuthFor(null)} className="text-xs text-slate-500 hover:text-slate-700 whitespace-nowrap">Cancel</button>
                            </div>
                            {progressAuthError && (
                              <p className="text-[10px] text-red-600">
                                {isLockedOut(adminLockouts, progressAuthName)
                                  ? `Too many incorrect attempts — locked for ${lockoutRemainingMinutes(adminLockouts, progressAuthName)} more minute${lockoutRemainingMinutes(adminLockouts, progressAuthName) === 1 ? "" : "s"}.`
                                  : "Incorrect admin name or PIN, or no access to this course."}
                              </p>
                            )}
                          </div>
                        </div>
                      )}
                      {groupSomeSelected && (
                        <div className="px-4 pb-3 -mt-1">
                          <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-2.5 flex items-center gap-2 flex-wrap">
                            <p className="text-xs text-emerald-800 font-medium">Set Member Federation for {groupSelectedCount} selected:</p>
                            <select value={bulkMfInputs[g.courseNumber || "none"] || ""}
                              onChange={e => setBulkMfInputs(prev => ({ ...prev, [g.courseNumber || "none"]: e.target.value }))}
                              className="border border-emerald-300 rounded-lg px-2.5 py-1.5 text-xs bg-white">
                              <option value="">Choose Member Federation...</option>
                              {MEMBER_FEDERATIONS.map(mf => <option key={mf.key} value={mf.key}>{mf.label}</option>)}
                            </select>
                            <button onClick={() => applyBulkMemberFederation(g.courseNumber || "none", g.records)}
                              disabled={!bulkMfInputs[g.courseNumber || "none"]}
                              className="text-xs font-semibold text-emerald-700 hover:text-emerald-800 disabled:text-slate-300 disabled:cursor-not-allowed">
                              Apply
                            </button>
                          </div>
                        </div>
                      )}
                      {!isCollapsed && (
                        <div className="px-4 pb-4 grid sm:grid-cols-2 gap-3">
                          {g.records.map(t => {
                            const cardCoach = coaches.find(c => c.id === t.coachId);
                            const { done, total } = courseworkProgress(t, cardCoach?.topics);
                            const items = total > 0 ? courseworkItems(t, cardCoach?.topics, t.team) : [];
                            const suggestedTopics = (cardCoach?.topics || []).filter(top => isTopicSuggestedByGap(top, idpGapText(cardCoach?.idp)));
                            const unfinishedLabels = items.filter(i => !i.done).map(i => i.label);
                            const hasNotYetCompetent = hasUnresolvedNyc(t, items);
                            const attendanceComplete = t.attendancePercent >= 100 && total > 0;
                            const isDetailsExpanded = expandedTaskId === t.id;
                            const isIdpExpanded = idpExpandedTaskId === t.id;
                            const matchingReports = (observations || [])
                              .filter(o => o.status !== "draft" && o.coachId === t.coachId && cnEq(o.courseNumber, t.courseNumber) && t.courseNumber)
                              .sort((a, b) => new Date(b.date) - new Date(a.date));
                            return (
                              <div key={t.id} id={`ct-task-${t.id}`} className="bg-white rounded-xl border border-slate-200 p-4">
                                {editingId === t.id ? renderTaskForm() : (
                                  <>
                                    <div className="flex items-start justify-between gap-2">
                                      <div className="flex items-start gap-2 flex-1 min-w-0">
                                        <input type="checkbox" checked={selectedTaskIds.has(t.id)} onChange={() => toggleTaskSelected(t.id)}
                                          className="rounded border-slate-300 mt-1 shrink-0" title="Nominate for delete" />
                                        <div className="min-w-0">
                                          <p className="font-semibold text-slate-900 text-sm truncate">{t.coachName}</p>
                                          {idpHasContent(cardCoach?.idp) && (
                                            <button type="button" onClick={() => setIdpExpandedTaskId(isIdpExpanded ? null : t.id)}
                                              className="inline-block mt-0.5 mb-0.5 text-[10px] font-medium bg-sky-50 text-sky-700 px-1.5 py-0.5 rounded-full hover:bg-sky-100">
                                              {isIdpExpanded ? "Hide IDP ▲" : "IDP on file ▼"}
                                            </button>
                                          )}
                                          <p className="text-xs text-slate-500 truncate">{t.courseTitle}{t.courseNumber ? ` (#${t.courseNumber})` : ""}</p>
                                        </div>
                                      </div>
                                      <div className="flex items-center gap-1.5 shrink-0">
                                        <button onClick={() => startEdit(t)} className="text-slate-500 hover:text-slate-700 p-1 rounded-md hover:bg-slate-100">
                                          <Pencil className="w-3.5 h-3.5" />
                                        </button>
                                        <button onClick={() => setConfirmDeleteId(t.id)} className="text-slate-500 hover:text-red-600 p-1 rounded-md hover:bg-red-50">
                                          <Trash2 className="w-3.5 h-3.5" />
                                        </button>
                                      </div>
                                    </div>

                                    {isIdpExpanded && cardCoach && (
                                      <div className="mt-3 border border-sky-200 bg-sky-50 rounded-lg p-3 space-y-1.5">
                                        <p className="text-xs font-semibold text-sky-900">Individual Development Plan — {cardCoach.name}</p>
                                        {cardCoach.idp.yearsCoaching && <p className="text-xs text-slate-600"><strong className="underline">Years Coaching:</strong> {cardCoach.idp.yearsCoaching}</p>}
                                        {cardCoach.idp.qualifications && <p className="text-xs text-slate-600"><strong className="underline">Qualifications:</strong> {cardCoach.idp.qualifications}</p>}
                                        {cardCoach.idp.mentor && <p className="text-xs text-slate-600"><strong className="underline">Mentor:</strong> {cardCoach.idp.mentor}</p>}
                                        {cardCoach.idp.strengths && <p className="text-xs text-slate-600 whitespace-pre-wrap"><strong className="underline">Strengths:</strong> {cardCoach.idp.strengths}</p>}
                                        {cardCoach.idp.performanceGap && <p className="text-xs text-slate-600 whitespace-pre-wrap"><strong className="underline">Performance Gap:</strong> {cardCoach.idp.performanceGap}</p>}
                                        {cardCoach.idp.goalsPlan && <p className="text-xs text-slate-600 whitespace-pre-wrap"><strong className="underline">Goals/Plan:</strong> {cardCoach.idp.goalsPlan}</p>}
                                        <CoachOwnAnswers idp={cardCoach.idp} />
                                        <CetIdpNotes idp={cardCoach.idp} />
                                        {stripAssessmentRubric(cardCoach.idp.fileText, cardCoach.name) && <div className="text-xs text-slate-500 mt-1 pt-1 border-t border-sky-100"><strong className="underline">Uploaded Document Notes:</strong><IdpNotes text={cardCoach.idp.fileText} coachName={cardCoach.name} /></div>}
                                      </div>
                                    )}

                                    <div className="mt-3">
                                      <div className="flex items-center justify-between mb-1">
                                        <p className="text-[10px] font-bold uppercase tracking-wide text-indigo-600">Attendance</p>
                                        <p className="text-xs font-bold text-slate-700">{t.attendancePercent}%</p>
                                      </div>
                                      <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden">
                                        <div className={`h-full ${t.attendancePercent >= 80 ? "bg-emerald-500" : t.attendancePercent >= 50 ? "bg-amber-500" : "bg-red-500"}`}
                                          style={{ width: `${Math.min(100, t.attendancePercent)}%` }} />
                                      </div>
                                    </div>
                                    <div className="mt-2">
                                      <div className="flex items-center justify-between mb-1">
                                        <p className="text-[10px] font-bold uppercase tracking-wide text-indigo-600">Online Modules</p>
                                        <p className="text-xs font-bold text-slate-700">{t.onlineModulesPercent || 0}%</p>
                                      </div>
                                      <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden">
                                        <div className={`h-full ${(t.onlineModulesPercent || 0) >= 80 ? "bg-emerald-500" : (t.onlineModulesPercent || 0) >= 50 ? "bg-amber-500" : "bg-red-500"}`}
                                          style={{ width: `${Math.min(100, t.onlineModulesPercent || 0)}%` }} />
                                      </div>
                                    </div>

                                    {(() => {
                                      const corrUnlocked = correspondenceOpen(t);
                                      const corrLog = [...(t.correspondence || [])].sort((x, y) => (y.date || "").localeCompare(x.date || ""));
                                      const corrOpen = corrOpenTaskId === t.id;
                                      if (!corrUnlocked) {
                                        return (
                                          <div className="mt-3 flex items-center gap-1.5 text-[11px] text-slate-400 bg-slate-50 rounded-lg px-2.5 py-1.5">
                                            <Lock className="w-3 h-3 shrink-0" /> Correspondence opens when attendance reaches 100%
                                          </div>
                                        );
                                      }
                                      const suggestion = suggestedCorrespondence(t, cardCoach?.topics);
                                      return (
                                        <div className="mt-3">
                                          <button type="button" onClick={() => setCorrOpenTaskId(corrOpen ? null : t.id)}
                                            className="flex items-center gap-1 text-xs font-semibold text-sky-700 hover:text-sky-800">
                                            <ChevronRight className={`w-3.5 h-3.5 transition-transform ${corrOpen ? "rotate-90" : ""}`} />
                                            Correspondence{corrLog.length ? ` (${corrLog.length})` : ""}
                                          </button>
                                          {corrOpen && (
                                            <div className="mt-2 rounded-lg border border-sky-200 bg-sky-50 p-3 space-y-3">
                                              <div className="rounded-lg bg-white border border-sky-100 px-2.5 py-2">
                                                <p className="text-[10px] font-bold uppercase tracking-wide text-sky-700 mb-1">Suggested email: {suggestion.type}</p>
                                                <p className="text-xs text-slate-600 whitespace-pre-wrap">{suggestion.body}</p>
                                                <button type="button" onClick={() => copyCorrespondenceDraft(t, suggestion)}
                                                  className="mt-2 text-xs font-semibold text-sky-700 bg-sky-100 hover:bg-sky-200 px-2.5 py-1 rounded-lg">
                                                  {corrCopiedId === t.id ? "Copied" : "Copy email"}
                                                </button>
                                              </div>
                                              <div className="space-y-1.5">
                                                <p className="text-[10px] font-bold uppercase tracking-wide text-sky-700">Log email sent</p>
                                                <div className="flex gap-1.5 flex-wrap">
                                                  <select value={corrDraft.type} onChange={e => setCorrDraft(d => ({ ...d, type: e.target.value }))}
                                                    className="text-xs border border-slate-200 rounded-lg px-2 py-1 bg-white">
                                                    {CORRESPONDENCE_TYPES.map(ty => <option key={ty} value={ty}>{ty}</option>)}
                                                  </select>
                                                  <input type="date" value={corrDraft.date} onChange={e => setCorrDraft(d => ({ ...d, date: e.target.value }))}
                                                    className="text-xs border border-slate-200 rounded-lg px-2 py-1 bg-white" />
                                                </div>
                                                <textarea value={corrDraft.note} onChange={e => setCorrDraft(d => ({ ...d, note: e.target.value }))} rows={2}
                                                  placeholder="Note (optional)" className="w-full text-xs border border-slate-200 rounded-lg px-2 py-1.5 bg-white" />
                                                <button type="button" onClick={() => addCorrespondence(t)}
                                                  className="text-xs font-semibold text-white bg-sky-700 hover:bg-sky-800 px-3 py-1.5 rounded-lg">Log</button>
                                              </div>
                                              {corrLog.length > 0 && (
                                                <ul className="space-y-1">
                                                  {corrLog.map(e => (
                                                    <li key={e.id} className="flex items-start justify-between gap-2 text-xs text-slate-600 bg-white border border-sky-100 rounded-lg px-2.5 py-1.5">
                                                      <span>
                                                        <strong>{e.type === "Outstanding items" ? "Items outstanding" : e.type}</strong> · {e.date ? new Date(e.date).toLocaleDateString("en-GB") : ""}{e.by ? ` · ${e.by}` : ""}
                                                        {e.note && <span className="block text-slate-500">{e.note}</span>}
                                                      </span>
                                                      <button type="button" onClick={() => deleteCorrespondence(t, e.id)} className="text-slate-300 hover:text-red-600 shrink-0" title="Remove entry">
                                                        <X className="w-3 h-3" />
                                                      </button>
                                                    </li>
                                                  ))}
                                                </ul>
                                              )}
                                            </div>
                                          )}
                                        </div>
                                      );
                                    })()}

                                    {total > 0 && (
                                      <button type="button" onClick={() => setExpandedTaskId(isDetailsExpanded ? null : t.id)}
                                        className={`mt-3 flex items-center gap-1 text-xs font-semibold ${
                                          done === total ? "text-indigo-600 hover:text-indigo-700" : "text-orange-600 hover:text-orange-700"
                                        }`}>
                                        <ChevronRight className={`w-3.5 h-3.5 transition-transform ${isDetailsExpanded ? "rotate-90" : ""}`} />
                                        {isDetailsExpanded ? "Hide full checklist" : `Expand full checklist (${done}/${total})`}
                                      </button>
                                    )}

                                    {isDetailsExpanded && (
                                      <div className="mt-3 pt-3 border-t border-slate-100 space-y-3">
                                        {t.checkpoint && (
                                          <div>
                                            <p className="text-[10px] font-bold uppercase tracking-wide text-indigo-600 mb-1">Current Checkpoint</p>
                                            <p className="text-sm text-slate-700 bg-slate-50 rounded-lg px-2.5 py-1.5">{t.checkpoint}</p>
                                          </div>
                                        )}
                                        {t.videoLink && (
                                          <a href={t.videoLink} target="_blank" rel="noopener noreferrer"
                                            className="inline-flex items-center gap-1.5 text-xs font-semibold text-indigo-600 hover:text-indigo-700 bg-indigo-50 px-2.5 py-1.5 rounded-lg">
                                            ▶ Watch Video
                                          </a>
                                        )}
                                        {total > 0 && (
                                          <div className="space-y-2">
                                            <div className="flex items-center justify-between">
                                              <p className="text-[10px] font-bold uppercase tracking-wide text-indigo-600">Full Checklist</p>
                                              <p className="text-xs font-bold text-slate-700">{done} of {total} completed</p>
                                            </div>
                                            <div className="space-y-2">
                                              {(() => {
                                                // Grouped subheaders instead of one flat list — the "group" tag on
                                                // each item comes from courseworkItems().
                                                const GROUP_ORDER = ["observation", "topics", "fixed", "custom", "modules"];
                                                const GROUP_LABELS = {
                                                  topics: isCDiploma(t.courseTitle) ? "Practical Assessment" : usesNewLabels(t) ? "Sessions" : "Session Topics",
                                                  observation: "Observation",
                                                  fixed: "Fixed Items",
                                                  custom: "Course Items",
                                                  modules: "Modules & Assessment",
                                                };
                                                const grouped = GROUP_ORDER
                                                  .map(g => ({ key: g, label: GROUP_LABELS[g], list: items.filter(it => (it.group || "modules") === g) }))
                                                  .filter(g => g.list.length > 0);
                                                return grouped.map(gr => (
                                                  <div key={gr.key} className="space-y-1">
                                                    <p className="text-[9px] font-bold uppercase tracking-wide text-slate-500 pt-1">{gr.label}</p>
                                                    {gr.list.map((item, i) => {
                                                      const itemObs = findItemObservations(observations, t, item.label);
                                                      const itemReport = itemObs.submitted;
                                                      return (
                                                        <div key={i}>
                                                        <div className="flex items-center justify-between gap-2 text-xs">
                                                          <span className={`flex items-center gap-1.5 ${item.done ? "text-slate-700" : "text-slate-500"}`}>
                                                            {item.done ? <Check className="w-3 h-3 text-emerald-600 shrink-0" /> : <span className="w-3 h-3 rounded-full border border-slate-300 inline-block shrink-0" />}
                                                            <ItemObsLink observations={observations} record={t} label={item.label} text={item.display} onViewReport={onViewReport} onEditDraft={onEditDraft} />
                                                            {suggestedTopics.includes(item.label) && <span className="text-amber-500" title="Suggested focus from IDP Performance Gap">★</span>}
                                                          </span>
                                                          <span className="flex items-center gap-1.5 shrink-0">
                                                            {item.label === "Goalscoring Presentation" ? (
                                                              teamEdit && teamEdit.id === t.id ? (
                                                                <span className="flex items-center gap-1" onClick={e => e.stopPropagation()}>
                                                                  <input autoFocus value={teamEdit.value} onChange={e => setTeamEdit({ id: t.id, value: e.target.value })}
                                                                    onKeyDown={e => { if (e.key === "Enter") saveTeamForTask(t, teamEdit.value); if (e.key === "Escape") setTeamEdit(null); }}
                                                                    placeholder="Team" className="w-32 border border-slate-300 rounded px-1.5 py-0.5 text-xs" />
                                                                  <button type="button" onClick={() => saveTeamForTask(t, teamEdit.value)} className="font-semibold text-emerald-700 hover:underline">Save</button>
                                                                  <button type="button" onClick={() => setTeamEdit(null)} className="text-slate-400 hover:underline">Cancel</button>
                                                                </span>
                                                              ) : (
                                                                <span className="flex items-center gap-1">
                                                                  {item.team && <span className="text-slate-500">({item.team})</span>}
                                                                  <button type="button" onClick={e => { e.stopPropagation(); setTeamEdit({ id: t.id, value: t.team || "" }); }} className="text-indigo-600 font-semibold hover:underline">{item.team ? "Edit" : "+ Team"}</button>
                                                                </span>
                                                              )
                                                            ) : (
                                                              item.team && <span className="text-slate-500">({item.team})</span>
                                                            )}
                                                            {item.outcome && (
                                                              <span className={`font-semibold px-1.5 py-0.5 rounded-full ${outcomeBadgeClass(item.outcome)}`}>{item.outcome}</span>
                                                            )}
                                                          </span>
                                                        </div>
                                                        {!item.done && t.courseworkNotes?.[item.label] && item.label !== "Online Modules" && item.label !== "Formative Assessment" && (
                                                          <p className="text-[11px] text-slate-500 italic pl-4.5 ml-0.5">{t.courseworkNotes[item.label]}</p>
                                                        )}
                                                        </div>
                                                      );
                                                    })}
                                                  </div>
                                                ));
                                              })()}
                                              {isBDiploma(t.courseTitle) && (() => {
                                                // B Diploma only for now. Ticks itself once the coach submits their IDP link. Shown for information only:
                                                // it is not part of the done/total count, so completion status is unchanged.
                                                const idpDone = idpHasCandidate(cardCoach?.idp);
                                                const sub = cardCoach?.idp?.candidate?.submittedAt;
                                                return (
                                                  <div className="space-y-1 border-t border-slate-100 pt-2">
                                                    <p className="text-[9px] font-bold uppercase tracking-wide text-slate-500">Development Plan</p>
                                                    <div className="flex items-center justify-between gap-2 text-xs">
                                                      <span className={`flex items-center gap-1.5 ${idpDone ? "text-slate-700" : "text-slate-500"}`}>
                                                        {idpDone ? <Check className="w-3 h-3 text-emerald-600 shrink-0" /> : <span className="w-3 h-3 rounded-full border border-slate-300 inline-block shrink-0" />}
                                                        IDP completed
                                                      </span>
                                                      {idpDone && sub && <span className="text-slate-500 shrink-0">{new Date(sub).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}</span>}
                                                    </div>
                                                  </div>
                                                );
                                              })()}
                                            </div>
                                            {(() => {
                                              const cn = (t.courseNumber || "").trim();
                                              const obsList = (observations || [])
                                                .filter(o => o.coachId === t.coachId && (cn
                                                  ? cnEq(o.courseNumber, cn)
                                                  : (o.formalCourseName || "") === t.courseTitle))
                                                .sort((a, b) => new Date(b.date || 0) - new Date(a.date || 0));
                                              if (obsList.length === 0) return null;
                                              return (
                                                <div className="space-y-1 pt-1">
                                                  <p className="text-[9px] font-bold uppercase tracking-wide text-slate-500">Observations</p>
                                                  {obsList.map(o => {
                                                    const isDraft = o.status === "draft";
                                                    const label = [o.sessionTopic || o.formalCourseName || "Observation", o.date].filter(Boolean).join(" · ");
                                                    return (
                                                      <div key={o.id} className="flex items-center justify-between gap-2 text-xs">
                                                        {isDraft ? (
                                                          <button type="button" onClick={() => onEditDraft && onEditDraft(o)} className="underline decoration-dotted text-left hover:text-indigo-600 text-slate-700">{label}</button>
                                                        ) : (
                                                          <button type="button" onClick={() => onViewReport && onViewReport(o.id)} className="underline decoration-dotted text-left hover:text-indigo-600 text-slate-700">{label}</button>
                                                        )}
                                                        {isDraft ? (
                                                          <span className="font-semibold px-1.5 py-0.5 rounded-full bg-amber-100 text-amber-700 shrink-0">(incomplete)</span>
                                                        ) : o.assessmentOutcome ? (
                                                          <span className={`font-semibold px-1.5 py-0.5 rounded-full shrink-0 ${outcomeBadgeClass(o.assessmentOutcome)}`}>Assessed: {o.assessmentOutcome}</span>
                                                        ) : null}
                                                      </div>
                                                    );
                                                  })}
                                                </div>
                                              );
                                            })()}
                                            {attendanceComplete && (
                                              <div className="pt-1 space-y-2">
                                                {done < total ? (
                                                  <div className="rounded-lg border border-red-300 bg-red-50 px-3 py-2">
                                                    <p className="text-xs font-semibold text-red-700 mb-1">Attendance complete — still to finish ({total - done} of {total}):</p>
                                                    <ul className="text-xs text-red-700 list-disc list-inside space-y-0.5">
                                                      {unfinishedLabels.map((l, i) => <li key={i}>{l}</li>)}
                                                    </ul>
                                                  </div>
                                                ) : hasNotYetCompetent ? (
                                                  <div className="rounded-lg border border-red-300 bg-red-50 px-3 py-2">
                                                    <p className="text-sm font-semibold text-red-700">Record a 20-25 min video at your club and submit</p>
                                                  </div>
                                                ) : (
                                                  <>
                                                    <div className="bg-emerald-600 text-white text-center text-sm font-semibold px-3 py-1.5 rounded-lg">
                                                      Completed
                                                    </div>
                                                    {matchingReports.length > 0 && (
                                                      <div className="space-y-1">
                                                        <p className="text-[10px] font-bold uppercase tracking-wide text-indigo-600">Session Observation Report{matchingReports.length === 1 ? "" : "s"}</p>
                                                        {matchingReports.map(r => (
                                                          <button key={r.id} onClick={() => onViewReport && onViewReport(r.id)}
                                                            className="w-full text-left text-xs font-medium text-indigo-700 bg-indigo-50 border border-indigo-200 px-2.5 py-1.5 rounded-lg hover:bg-indigo-100 flex items-center justify-between">
                                                            <span>{new Date(r.date).toLocaleDateString("en-GB")}{r.sessionTopic ? ` · ${r.sessionTopic}` : ""}</span>
                                                            <ChevronRight className="w-3.5 h-3.5 shrink-0" />
                                                          </button>
                                                        ))}
                                                      </div>
                                                    )}
                                                  </>
                                                )}
                                              </div>
                                            )}
                                          </div>
                                        )}
                                        {blockOptionsForTask(t).length > 0 && (() => {
                                          const blockOpts = blockOptionsForTask(t);
                                          const activeBlock = activeBlockForTask(t);
                                          const activeIdx = blockOpts.indexOf(activeBlock);
                                          const statuses = t.blockStatuses || {};
                                          const canSetActive = progressAuthed && adminHasCourseAccess(progressAuthMatch, t.courseNumber, t.memberFederation);
                                          const reopenedBlock = reopenedBlockByTask[t.id];
                                          // Only blocks up to and including the active one are shown — a block
                                          // that hasn't started yet has nothing to display.
                                          const visibleBlocks = blockOpts.slice(0, activeIdx + 1);
                                          return (
                                            <div className="rounded-lg border border-violet-200 bg-violet-50 p-2.5 space-y-2">
                                              <p className="text-[10px] font-bold uppercase tracking-wide text-violet-700">Progress Tracking</p>
                                              {visibleBlocks.map(block => {
                                                const isActive = block === activeBlock;
                                                const isReopened = reopenedBlock === block;
                                                const locked = !isActive && !isReopened;
                                                const status = normProgress(statuses[block]) || null;
                                                return (
                                                  <div key={block} className={locked ? "opacity-80" : ""}>
                                                    <div className="flex items-center justify-between gap-2 mb-1">
                                                      <p className="text-[10px] font-semibold text-violet-600">{block}{locked ? " (locked)" : ""}</p>
                                                      {locked && (
                                                        <button onClick={() => requestReopenBlock(t, block)} className="text-[10px] font-semibold text-violet-500 hover:text-violet-700 flex items-center gap-0.5">
                                                          <Lock className="w-2.5 h-2.5" /> Reopen (Full Admin)
                                                        </button>
                                                      )}
                                                    </div>
                                                    <div className="flex gap-1.5 flex-wrap">
                                                      {PROGRESS_STATUSES.map(s => (
                                                        <button key={s} disabled={locked} onClick={() => setBlockStatus(t, block, s)}
                                                          className={`text-xs font-medium px-2 py-1 rounded-full border transition-colors ${
                                                            status === s
                                                              ? s === "Tracking Ahead" ? "bg-emerald-100 text-emerald-700 border-emerald-300"
                                                              : s === "Needs Assistance" ? "bg-red-100 text-red-700 border-red-300"
                                                              : "bg-amber-100 text-amber-700 border-amber-300"
                                                              : "bg-white text-slate-500 border-slate-200"
                                                          } ${locked ? "cursor-not-allowed" : !canSetActive ? "opacity-70 cursor-pointer" : ""}`}>
                                                          {s}
                                                        </button>
                                                      ))}
                                                    </div>
                                                    {hasEngagement(t) && <div className="flex items-center gap-1.5 mt-1.5" title={ENGAGEMENT_TITLE}>
                                                      <span className="text-[10px] font-semibold text-violet-600">Classroom engagement</span>
                                                      {ENGAGEMENT_LEVELS.map(n => (
                                                        <button key={n} type="button" disabled={locked} onClick={() => setBlockEngagement(t, block, n)}
                                                          className={`w-7 h-7 text-xs font-semibold rounded-full border transition-colors ${
                                                            (t.blockEngagement || {})[block] === n ? "bg-violet-600 text-white border-violet-600" : "bg-white text-slate-500 border-slate-200"
                                                          } ${locked ? "cursor-not-allowed opacity-60" : !canSetActive ? "opacity-70 cursor-pointer" : ""}`}>
                                                          {n}
                                                        </button>
                                                      ))}
                                                    </div>}
                                                    {status && (
                                                      <div className="mt-1.5">
                                                        <textarea
                                                          defaultValue={t.blockNotes?.[block] || ""}
                                                          onBlur={e => setBlockNote(t, block, e.target.value)}
                                                          disabled={locked}
                                                          placeholder={`Notes for ${block}...`}
                                                          rows={2}
                                                          className="w-full text-xs border border-violet-200 rounded-md px-2 py-1 bg-white text-slate-700 placeholder:text-slate-500 disabled:bg-slate-50 disabled:text-slate-500 disabled:cursor-not-allowed"
                                                        />
                                                      </div>
                                                    )}
                                                    {!status && isActive && (
                                                      <p className="text-[10px] text-violet-500 mt-1">Not yet set for {block}.</p>
                                                    )}
                                                  </div>
                                                );
                                              })}
                                              {progressAuthForTaskId === t.id && (
                                                <div className="border-t border-violet-200 pt-2 space-y-1.5">
                                                  <p className="text-[10px] text-violet-700">Enter an admin name and PIN with access to this course to set progress.</p>
                                                  <div className="flex gap-1.5">
                                                    <input value={progressAuthName} onChange={e => { setProgressAuthName(e.target.value); setProgressAuthError(false); }} placeholder="Admin name"
                                                      className={`flex-1 border rounded-lg px-2 py-1.5 text-xs ${progressAuthError ? "border-red-400" : "border-violet-300"}`} />
                                                    <input type="password" inputMode="numeric" maxLength={6} value={progressAuthPin}
                                                      onChange={e => { setProgressAuthPin(e.target.value.replace(/\D/g, "").slice(0, 6)); setProgressAuthError(false); }}
                                                      onKeyDown={e => { if (e.key === "Enter") handleProgressAuth(); }}
                                                      placeholder="PIN" className={`w-20 border rounded-lg px-2 py-1.5 text-xs text-center tracking-widest ${progressAuthError ? "border-red-400" : "border-violet-300"}`} />
                                                    <button onClick={handleProgressAuth} className="text-xs font-semibold text-violet-700 hover:text-violet-800 whitespace-nowrap">Unlock</button>
                                                  </div>
                                                  {progressAuthError && (
                                                    <p className="text-[10px] text-red-600">
                                                      {isLockedOut(adminLockouts, progressAuthName)
                                                        ? `Too many incorrect attempts — locked for ${lockoutRemainingMinutes(adminLockouts, progressAuthName)} more minute${lockoutRemainingMinutes(adminLockouts, progressAuthName) === 1 ? "" : "s"}.`
                                                        : "Incorrect admin name or PIN, or no access to this course."}
                                                    </p>
                                                  )}
                                                </div>
                                              )}
                                              {reopenAuthForTaskBlock && reopenAuthForTaskBlock.taskId === t.id && (
                                                <div className="border-t border-violet-200 pt-2 space-y-1.5">
                                                  <p className="text-[10px] text-violet-700">Reopening {reopenAuthForTaskBlock.block} needs a Full Admin name and PIN.</p>
                                                  <div className="flex gap-1.5">
                                                    <input value={progressAuthName} onChange={e => { setProgressAuthName(e.target.value); setProgressAuthError(false); }} placeholder="Full Admin name"
                                                      className={`flex-1 border rounded-lg px-2 py-1.5 text-xs ${progressAuthError ? "border-red-400" : "border-violet-300"}`} />
                                                    <input type="password" inputMode="numeric" maxLength={6} value={progressAuthPin}
                                                      onChange={e => { setProgressAuthPin(e.target.value.replace(/\D/g, "").slice(0, 6)); setProgressAuthError(false); }}
                                                      onKeyDown={e => { if (e.key === "Enter") handleProgressAuth(); }}
                                                      placeholder="PIN" className={`w-20 border rounded-lg px-2 py-1.5 text-xs text-center tracking-widest ${progressAuthError ? "border-red-400" : "border-violet-300"}`} />
                                                    <button onClick={handleProgressAuth} className="text-xs font-semibold text-violet-700 hover:text-violet-800 whitespace-nowrap">Unlock</button>
                                                  </div>
                                                  <button onClick={() => setReopenAuthForTaskBlock(null)} className="text-[10px] text-slate-500 hover:text-slate-700">Cancel</button>
                                                  {progressAuthError && (
                                                    <p className="text-[10px] text-red-600">
                                                      {isLockedOut(adminLockouts, progressAuthName)
                                                        ? `Too many incorrect attempts — locked for ${lockoutRemainingMinutes(adminLockouts, progressAuthName)} more minute${lockoutRemainingMinutes(adminLockouts, progressAuthName) === 1 ? "" : "s"}.`
                                                        : "Incorrect admin name or PIN, or this admin isn't a Full Admin."}
                                                    </p>
                                                  )}
                                                </div>
                                              )}
                                            </div>
                                          );
                                        })()}
                                        {recommendationLabelFor(t.courseTitle) && t.attendancePercent >= 100 && (t.onlineModulesPercent || 0) >= 100 && total > 0 && done === total && (() => {
                                          const canSetRec = progressAuthed && adminHasCourseAccess(progressAuthMatch, t.courseNumber, t.memberFederation);
                                          const draftNotes = recommendNotesDraft[t.id] !== undefined ? recommendNotesDraft[t.id] : (t.recommendNextLevelNotes || "");
                                          return (
                                            <div className="rounded-lg border border-sky-200 bg-sky-50 p-2.5 space-y-1.5">
                                              <label className="flex items-center gap-2 text-xs font-semibold text-sky-800 cursor-pointer">
                                                <input type="checkbox" checked={!!t.recommendNextLevel}
                                                  onChange={() => setRecommendation(t, !t.recommendNextLevel, t.recommendNextLevelNotes || "")}
                                                  className="rounded border-sky-300" />
                                                {recommendationLabelFor(t.courseTitle)}
                                              </label>
                                              <input value={draftNotes}
                                                onChange={e => setRecommendNotesDraft(prev => ({ ...prev, [t.id]: e.target.value }))}
                                                onFocus={() => { if (!canSetRec) promptUnlockFor(t); }}
                                                onBlur={() => { if (canSetRec && recommendNotesDraft[t.id] !== undefined) setRecommendation(t, t.recommendNextLevel, recommendNotesDraft[t.id]); }}
                                                placeholder="Optional note (visible on the Course Report)..." maxLength={200}
                                                className="w-full border border-sky-200 rounded-md px-2 py-1 text-xs text-slate-600" />
                                              {progressAuthForTaskId === t.id && !canSetRec && (blockOptionsForTask(t).length > 0 ? (
                                                <p className="text-[10px] text-sky-700">Enter your admin name and PIN in Progress Tracking above to tick or save a note here — notes typed before unlocking aren't saved.</p>
                                              ) : (
                                                <div className="space-y-1">
                                                  <p className="text-[10px] text-sky-700">Enter an admin name and PIN for this course to tick or save a note — notes typed before unlocking aren't saved.</p>
                                                  <div className="flex gap-1.5">
                                                    <input value={progressAuthName} onChange={e => { setProgressAuthName(e.target.value); setProgressAuthError(false); }} placeholder="Admin name"
                                                      className={`flex-1 border rounded-lg px-2 py-1.5 text-xs ${progressAuthError ? "border-red-400" : "border-sky-300"}`} />
                                                    <input type="password" inputMode="numeric" maxLength={6} value={progressAuthPin}
                                                      onChange={e => { setProgressAuthPin(e.target.value.replace(/\D/g, "").slice(0, 6)); setProgressAuthError(false); }}
                                                      onKeyDown={e => { if (e.key === "Enter") handleProgressAuth(); }}
                                                      placeholder="PIN" className={`w-20 border rounded-lg px-2 py-1.5 text-xs text-center tracking-widest ${progressAuthError ? "border-red-400" : "border-sky-300"}`} />
                                                    <button onClick={handleProgressAuth} className="text-xs font-semibold text-sky-700 hover:text-sky-800 whitespace-nowrap">Unlock</button>
                                                  </div>
                                                  {progressAuthError && <p className="text-[10px] text-red-600">Incorrect admin name or PIN.</p>}
                                                </div>
                                              ))}
                                            </div>
                                          );
                                        })()}
                                        <div className="flex items-center gap-2 flex-wrap">
                                          <button onClick={() => handleSaveCandidatePdf(t, cardCoach)} disabled={savingCandidatePdfId === t.id}
                                            className="flex items-center gap-1.5 text-xs font-semibold text-emerald-700 border border-emerald-300 px-2.5 py-1.5 rounded-lg hover:bg-emerald-50 disabled:opacity-50">
                                            <FileText className="w-3.5 h-3.5" /> {savingCandidatePdfId === t.id ? "Saving..." : `Save PDF for ${t.coachName}`}
                                          </button>
                                          <button onClick={() => downloadHtml(buildCandidateHtml(t, cardCoach, observations), `${(t.coachName || "candidate").replace(/[^a-z0-9]+/gi, "-")}-observation-history.html`)}
                                            className="flex items-center gap-1.5 text-xs font-semibold text-slate-600 border border-slate-300 px-2.5 py-1.5 rounded-lg hover:bg-slate-100">
                                            <FileText className="w-3.5 h-3.5" /> Download HTML
                                          </button>
                                          {total > 0 && done < total && (
                                            <button onClick={() => handleSaveOutstandingPdf(t, cardCoach)} disabled={savingOutstandingPdfId === t.id}
                                              className="flex items-center gap-1.5 text-xs font-semibold text-orange-700 border border-orange-300 px-2.5 py-1.5 rounded-lg hover:bg-orange-50 disabled:opacity-50">
                                              <FileText className="w-3.5 h-3.5" /> {savingOutstandingPdfId === t.id ? "Saving..." : "Download Outstanding (PDF)"}
                                            </button>
                                          )}
                                        </div>
                                      </div>
                                    )}

                                    {confirmDeleteId === t.id && (
                                      <div className="mt-3 flex items-center gap-2 bg-red-50 border border-red-200 rounded-lg p-2.5">
                                        <p className="text-xs text-red-700 flex-1">Delete this record for {t.coachName}?</p>
                                        <button onClick={() => deleteTask(t.id)} className="text-xs font-semibold text-red-700 hover:text-red-800 whitespace-nowrap">Delete</button>
                                        <button onClick={() => setConfirmDeleteId(null)} className="text-xs text-slate-500 hover:text-slate-700 whitespace-nowrap">Cancel</button>
                                      </div>
                                    )}
                                  </>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })}
                </div>
                      )}
                    </div>
                  );
                })}
              </div>
            );
          })()}
        </>
      )}
    </div>
  );
}

// A drop-in replacement for <textarea> that adds a dictation mic button —
// useful since CETs are often typing these notes live, pitch-side, while
// watching a session. Uses the browser's built-in Web Speech API (no
// external service or API key needed); the mic button simply doesn't
// render in browsers that don't support it (Firefox, notably), so it
// degrades to a plain textarea with no error or broken state.
function VoiceTextarea({ value, onChange, className, rows, placeholder, ...rest }) {
  const [listening, setListening] = useState(false);
  const [supported, setSupported] = useState(false);
  const recognitionRef = useRef(null);
  const baseValueRef = useRef("");

  useEffect(() => {
    const SR = typeof window !== "undefined" && (window.SpeechRecognition || window.webkitSpeechRecognition);
    setSupported(!!SR);
    return () => { recognitionRef.current && recognitionRef.current.stop(); };
  }, []);

  function stopListening() {
    recognitionRef.current && recognitionRef.current.stop();
    setListening(false);
  }

  function toggleListening() {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) return;
    if (listening) {
      stopListening();
      return;
    }
    const recognition = new SR();
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.lang = "en-AU";
    baseValueRef.current = value || "";
    recognition.onresult = (event) => {
      let transcript = "";
      for (let i = 0; i < event.results.length; i++) transcript += event.results[i][0].transcript;
      const sep = baseValueRef.current && !baseValueRef.current.endsWith(" ") ? " " : "";
      onChange({ target: { value: `${baseValueRef.current}${sep}${transcript}`.trim() } });
    };
    recognition.onerror = () => setListening(false);
    recognition.onend = () => setListening(false);
    recognitionRef.current = recognition;
    recognition.start();
    setListening(true);
  }

  return (
    <div className="relative">
      <textarea value={value} onChange={onChange} rows={rows} placeholder={placeholder} className={className}
        {...rest}
        onBlur={(e) => { if (listening) stopListening(); rest.onBlur && rest.onBlur(e); }} />
      {supported && (
        <button type="button" onClick={toggleListening} onMouseDown={(e) => e.preventDefault()}
          title={listening ? "Stop dictation" : "Dictate with your voice"}
          className={`absolute bottom-2 right-2 w-10 h-10 rounded-full flex items-center justify-center transition-colors shrink-0 ${
            listening ? "bg-red-500 text-white animate-pulse" : "bg-white text-slate-500 border border-slate-200 hover:text-slate-600 hover:border-slate-300"
          }`}>
          <Mic className="w-5 h-5" />
        </button>
      )}
    </div>
  );
}

// Keeps a fixed-position element correctly anchored to what's actually
// visible on screen once the on-screen keyboard is open. Plain CSS
// position:fixed is anchored to the full layout viewport, which on
// mobile (iOS Safari especially) doesn't shrink when the keyboard opens
// -- so a fixed element can end up pushed out of view or hidden behind
// the keyboard even though nothing about its own CSS changed. Tracking
// window.visualViewport (supported on iOS Safari 13+ and Chrome/Android)
// gives the real visible height and vertical offset so those elements
// can be repositioned to match what the user can actually see.
function useVisualViewportKeyboard() {
  const [state, setState] = useState({ offsetTop: 0, insetBottom: 0 });
  useEffect(() => {
    const vv = typeof window !== "undefined" ? window.visualViewport : null;
    if (!vv) return;
    function handle() {
      const rawInset = window.innerHeight - vv.height - vv.offsetTop;
      const clampedInset = rawInset > 40 ? Math.min(rawInset, window.innerHeight * 0.45) : 0;
      setState({
        offsetTop: vv.offsetTop,
        insetBottom: clampedInset,
      });
    }
    handle();
    vv.addEventListener("resize", handle);
    vv.addEventListener("scroll", handle);
    return () => {
      vv.removeEventListener("resize", handle);
      vv.removeEventListener("scroll", handle);
    };
  }, []);
  return state;
}

// ---- Shared session helpers (two coaches in one New Observation form) ----
// The per-coach part of a form: scores, feedback, plan, notes. The two coaches of a
// shared session each have one of these; only the one on screen lives in the form's
// own state, the other is parked and swapped in when the coach switch is pressed.
function emptySlotFields() {
  return {
    areas: emptyAreas(), sochangeit: emptySochangeit(), strengths: "", areasForDevelopment: "",
    planNotes: "", actionPlan: ["", "", ""], assessmentOutcome: "", outcomeManuallySet: false,
    potentialPathways: [], cetNotes: "", pitchLength: "", pitchWidth: "",
  };
}
function slotFieldsFromObs(o) {
  const ar = o.areas || emptyAreas();
  const th = o.sessionType === "formal" ? diplomaThresholdFor(o.formalCourseName) : null;
  const total = areasTotal(ar);
  const sugg = total >= HIGHLY_COMPETENT_THRESHOLD ? "Highly Competent" : total >= (th ?? 9) ? "Competent" : "Not Yet Competent";
  return {
    areas: ar,
    sochangeit: o.sochangeit || emptySochangeit(),
    strengths: o.strengths || "",
    areasForDevelopment: o.areas_feedback || "",
    planNotes: o.planNotes || "",
    actionPlan: [...(Array.isArray(o.actionPlan) ? o.actionPlan : []), "", "", ""].slice(0, 3),
    assessmentOutcome: o.assessmentOutcome || "",
    outcomeManuallySet: !!o.assessmentOutcome && o.assessmentOutcome !== sugg,
    potentialPathways: o.potentialPathways || [],
    cetNotes: o.cetNotes || "",
    pitchLength: "", pitchWidth: "",
  };
}
function areasAreComplete(ar) {
  return ASSESSMENT_AREAS.every(a => {
    const score = ar[a.key]?.score;
    if (typeof score !== "number") return false;
    if (score <= 1 && !(ar[a.key].notes || "").trim()) return false;
    return true;
  });
}
function slotHasData(f) {
  if (!f) return false;
  return ASSESSMENT_AREAS.some(a => typeof f.areas?.[a.key]?.score === "number" || (f.areas?.[a.key]?.notes || "").trim())
    || [f.strengths, f.areasForDevelopment, f.planNotes, f.cetNotes, f.pitchLength, f.pitchWidth].some(s => (s || "").trim())
    || (f.actionPlan || []).some(a => (a || "").trim())
    || Object.values(f.sochangeit || {}).some(Boolean);
}
function upsertMany(list, records) {
  const next = [...list];
  records.forEach(r => {
    const i = next.findIndex(o => o.id === r.id);
    if (i !== -1) next[i] = r; else next.push(r);
  });
  return next;
}

function NewObservation({ coaches, courses, educators, saveCoaches, saveEducators, observations, saveObservations, completedTasks, existingObservation, seed, defaultMemberFederation, onSaved, onCancel }) {
  const isEditing = !!existingObservation;
  // `seed` pre-fills a brand-new observation (used for the second coach of a shared
  // session). Everything below that starts from the saved record starts from this instead.
  const src = existingObservation || seed || null;

  // The second coach of a shared session starts at Assessment Scoring: the session
  // details and plan come from the first coach's report and are not edited here
  // (only the pitch size can be revised).
  const lockEarly = !!src?.sharedSecond;
  const [step, setStep] = useState(() => (src?.sharedSecond ? 2 : 0));
  const [typeOfSessionOpen, setTypeOfSessionOpen] = useState(false);
  const [coachId, setCoachId] = useState(() => src?.coachId || "");
  const [coachSearchQuery, setCoachSearchQuery] = useState("");
  const [coachDropdownOpen, setCoachDropdownOpen] = useState(false);
  // When a Course Number is entered, the coach pickers narrow to the coaches
  // on that course (from Coaches Progress). "Show all" overrides it.
  const [showAllCoaches, setShowAllCoaches] = useState(false);
  const [courseNumOther, setCourseNumOther] = useState(false);
  const [newCoachName, setNewCoachName] = useState("");
  const [newCoachClub, setNewCoachClub] = useState("");
  const [showIdpEditor, setShowIdpEditor] = useState(false);
  const [idpForm, setIdpForm] = useState(emptyIdp());
  const [idpParsing, setIdpParsing] = useState(false);
  const [idpError, setIdpError] = useState("");

  const initialEducatorMatch = src
    ? educators.find(e => e.name.toLowerCase() === (src.coachEducatorName || "").toLowerCase())
    : null;
  const [educatorRole, setEducatorRole] = useState(() => src?.educatorRole || "Coach Education Tutor (CET)");
  const [educatorId, setEducatorId] = useState(() => {
    if (!src) return "";
    return initialEducatorMatch ? initialEducatorMatch.id : "__new__";
  });
  const [educatorSearchQuery, setEducatorSearchQuery] = useState("");
  const [educatorDropdownOpen, setEducatorDropdownOpen] = useState(false);
  const [newEducatorName, setNewEducatorName] = useState(() => {
    if (!src) return "";
    return initialEducatorMatch ? "" : (src.coachEducatorName || "");
  });

  const [date, setDate] = useState(() => src?.date || todayLocalISO());
  const [memberFederation, setMemberFederation] = useState(() => src?.memberFederation || defaultMemberFederation || DEFAULT_MEMBER_FEDERATION);
  const [sessionType, setSessionType] = useState(() => src?.sessionType || "formal");

  const initialCourseMatch = src
    ? courses.find(c => c.title === src.formalCourseName)
    : null;
  const [formalCourseOption, setFormalCourseOption] = useState(() => {
    if (!src || !src.formalCourseName) return "";
    return initialCourseMatch ? initialCourseMatch.id : "__other__";
  });
  const [formalCourseName, setFormalCourseName] = useState(() => src?.formalCourseName || "");
  const [diplomaBlock, setDiplomaBlock] = useState(() => src?.diplomaBlock || "");
  const [courseNumber, setCourseNumber] = useState(() => src?.courseNumber || "");
  const [ageGroup, setAgeGroup] = useState(() => src?.ageGroup || "");
  const [keyOutcomesFocus, setKeyOutcomesFocus] = useState(() => src?.keyOutcomesFocus || "");
  const initialTopicCoach = src ? coaches.find(c => c.id === src.coachId) : null;
  const [sessionTopicOption, setSessionTopicOption] = useState(() => {
    if (!src || !src.sessionTopic) return "";
    const topics = initialTopicCoach?.topics || [];
    return topics.includes(src.sessionTopic) ? src.sessionTopic : "__other__";
  });
  const [sessionTopic, setSessionTopic] = useState(() => src?.sessionTopic || "");
  const [coachingActivity, setCoachingActivity] = useState(() => src?.coachingActivity || "");
  const [sessionPlan, setSessionPlan] = useState(() => src?.sessionPlan ? { ...emptySessionPlan(), ...src.sessionPlan } : emptySessionPlan());
  const [areas, setAreas] = useState(() => src?.areas || emptyAreas());
  const [sochangeit, setSochangeit] = useState(() => src?.sochangeit || emptySochangeit());
  const [strengths, setStrengths] = useState(() => src?.strengths || "");
  const [areasForDevelopment, setAreasForDevelopment] = useState(() => src?.areas_feedback || "");
  const [planNotes, setPlanNotes] = useState(() => src?.planNotes || "");
  const [actionPlan, setActionPlan] = useState(() => src?.actionPlan || ["", "", ""]);
  const [assessmentOutcome, setAssessmentOutcome] = useState(() => src?.assessmentOutcome || "");
  const [assessorSignature, setAssessorSignature] = useState(() => src?.assessorSignature || "");
  const [autoSignature, setAutoSignature] = useState("");
  const [cetNotes, setCetNotes] = useState(() => src?.cetNotes || "");

  // Floating stopwatch shown only during Assessment Scoring (step 2) — helps
  // CETs time how long they spend observing before scoring. Resets when
  // leaving the observation, not persisted with the record.
  // Time is measured from the device clock (Date.now), not by counting ticks, so
  // it stays right when the phone sleeps or the tab is in the background (the
  // browser pauses timers then; the clock keeps going).
  const [swBaseMs, setSwBaseMs] = useState(0);          // milliseconds banked before the current run
  const [swStartedAt, setSwStartedAt] = useState(null); // Date.now() when the current run began
  const [swNow, setSwNow] = useState(() => Date.now());
  const swRunning = swStartedAt !== null;
  const swSeconds = Math.floor((swBaseMs + (swRunning ? Math.max(0, swNow - swStartedAt) : 0)) / 1000);
  useEffect(() => {
    if (!swRunning) return;
    const tick = () => setSwNow(Date.now());
    tick();
    const id = setInterval(tick, 500);
    document.addEventListener("visibilitychange", tick);
    window.addEventListener("focus", tick);
    window.addEventListener("pageshow", tick);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", tick);
      window.removeEventListener("focus", tick);
      window.removeEventListener("pageshow", tick);
    };
  }, [swRunning]);
  function swToggle() {
    if (swRunning) {
      setSwBaseMs(b => b + Math.max(0, Date.now() - swStartedAt));
      setSwStartedAt(null);
    } else {
      const now = Date.now();
      setSwNow(now);
      setSwStartedAt(now);
    }
  }
  function swReset() { setSwStartedAt(null); setSwBaseMs(0); }
  function swFormat(total) {
    const m = Math.floor(total / 60);
    const s = total % 60;
    return `${m}:${s.toString().padStart(2, "0")}`;
  }
  const keyboard = useVisualViewportKeyboard();
  const courseNumberTrim = (courseNumber || "").trim();
  const courseCoachIds = courseNumberTrim
    ? new Set((completedTasks || []).filter(t => cnEq(t.courseNumber, courseNumberTrim) && t.coachId).map(t => t.coachId))
    : null;
  const courseFilterOn = !!courseCoachIds && !showAllCoaches;
  const coachesForPicker = courseFilterOn ? coaches.filter(c => courseCoachIds.has(c.id)) : coaches;
  // General Notes bar (step 2) is pinned to the bottom of the screen. On a phone it sits
  // right above the keyboard and covers the box being typed in, so: it starts folded on
  // small screens, and while the keyboard is up for any other box it steps out of the way.
  const [notesOpen, setNotesOpen] = useState(() => typeof window === "undefined" || window.innerWidth >= 640);
  const [notesFocused, setNotesFocused] = useState(false);
  const notesBoxRef = useRef(null);
  const keyboardUp = keyboard.insetBottom > 0;
  const notesVisibleFull = notesOpen && (!keyboardUp || notesFocused);
  const [potentialPathways, setPotentialPathways] = useState(() => src?.potentialPathways || []);

  // Shared session: two coaches delivered the same session. Each coach still gets
  // their own observation (own scores, feedback, history, progress); the two are
  // linked by a shared id and show "Shared session with ...".
  const sharedIdRef = useRef(src?.sharedSessionId || "");
  const [sharedWithCoachId, setSharedWithCoachId] = useState(() => src?.sharedWithCoachId || "");
  const [sharedSearch, setSharedSearch] = useState("");
  const [sharedOpen, setSharedOpen] = useState(false);
  const sharedPartner = coaches.find(c => c.id === sharedWithCoachId);
  const sharedPartnerName = sharedPartner?.name || src?.sharedWithName || "";
  function sharedFields() {
    if (!sharedWithCoachId) return {};
    if (!sharedIdRef.current) sharedIdRef.current = uid();
    return { sharedSessionId: sharedIdRef.current, sharedWithCoachId, sharedWithName: sharedPartnerName, ...(lockEarly ? { sharedSecond: true } : {}) };
  }

  const selectedCoach = coaches.find(c => c.id === coachId);
  const usingNewCoach = coachId === "__new__";
  const matchedCompletedTask = (completedTasks || []).find(t =>
    t.coachId === coachId &&
    ((courseNumber && cnEq(t.courseNumber, courseNumber)) ||
     (!courseNumber && t.courseTitle === formalCourseName))
  );
  const proposedCetName = (matchedCompletedTask?.cet || "").trim();
  const selectedEducator = educators.find(e => e.id === educatorId);
  const usingNewEducator = educatorId === "__new__";
  const roleOptions = EDUCATOR_ROLES[sessionType] || EDUCATOR_ROLES.informal;
  const isCetRole = educatorRole === "Coach Education Tutor (CET)";
  const isTdRole = educatorRole === "Technical Director / Coaching Coordinator";
  const runningTotal = areasTotal(areas);
  const threshold = sessionType === "formal" ? diplomaThresholdFor(formalCourseName) : null;
  const effectiveThreshold = threshold ?? 9;
  const suggestedOutcome = runningTotal >= HIGHLY_COMPETENT_THRESHOLD ? "Highly Competent"
    : runningTotal >= effectiveThreshold ? "Competent" : "Not Yet Competent";

  const [outcomeManuallySet, setOutcomeManuallySet] = useState(() => {
    if (!existingObservation?.assessmentOutcome) return false;
    const initialAreas = existingObservation.areas || emptyAreas();
    const initialTotal = areasTotal(initialAreas);
    const th = existingObservation.sessionType === "formal" ? diplomaThresholdFor(existingObservation.formalCourseName) : null;
    const eff = th ?? 9;
    const sugg = initialTotal >= HIGHLY_COMPETENT_THRESHOLD ? "Highly Competent" : initialTotal >= eff ? "Competent" : "Not Yet Competent";
    return existingObservation.assessmentOutcome !== sugg;
  });
  useEffect(() => {
    if (!outcomeManuallySet) setAssessmentOutcome(suggestedOutcome);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [suggestedOutcome]);

  // Keyed off the actual score, not the assessmentOutcome dropdown value —
  // that dropdown can lag behind the real score if it was manually touched
  // earlier in the session (outcomeManuallySet), which previously meant this
  // box wouldn't appear at 16+ until the dropdown was flipped by hand.
  const isHighlyCompetent = runningTotal >= HIGHLY_COMPETENT_THRESHOLD;
  const isNotYetCompetent = (assessmentOutcome || suggestedOutcome) === "Not Yet Competent";

  // ---- Shared session: both coaches in this one form ----
  // "A" is the coach being observed, "B" the second coach picked on Session Details.
  // Scoring, Feedback and Development Plan show one coach at a time with a switch
  // (labelled with their names). Each can be submitted on its own, or both together;
  // whoever isn't submitted is kept as a draft to finish later.
  const suggestedOutcomeFor = (ar) => {
    const t = areasTotal(ar);
    return t >= HIGHLY_COMPETENT_THRESHOLD ? "Highly Competent" : t >= effectiveThreshold ? "Competent" : "Not Yet Competent";
  };
  const dualEligible = !!sharedWithCoachId && !!coachId && !usingNewCoach && !lockEarly && existingObservation?.status !== "submitted";
  const partnerRecord = dualEligible && sharedIdRef.current
    ? (observations || []).find(o => o.sharedSessionId === sharedIdRef.current && o.coachId === sharedWithCoachId)
    : null;
  // If the other coach was already submitted (e.g. on its own earlier) this is a normal one-coach form.
  const dual = dualEligible && (!partnerRecord || partnerRecord.status === "draft");
  const nameA = (selectedCoach?.name || src?.coachName || "").trim() || "Coach 1";
  const nameB = (sharedPartnerName || "").trim() || "Coach 2";
  const [activeSlot, setActiveSlot] = useState("A");
  const [pitchOverL, setPitchOverL] = useState("");
  const [pitchOverW, setPitchOverW] = useState("");
  const pitchOverLRef = useRef(null);
  const pitchOverWRef = useRef(null);
  const slotData = useRef(null);
  const partnerIdRef = useRef("");
  if (slotData.current === null) {
    slotData.current = { A: null, B: null };
    if (partnerRecord && partnerRecord.status === "draft") {
      const f = slotFieldsFromObs(partnerRecord);
      const pp = partnerRecord.sessionPlan || {};
      if ((pp.pitchLength || "") !== (sessionPlan.pitchLength || "")) f.pitchLength = pp.pitchLength || "";
      if ((pp.pitchWidth || "") !== (sessionPlan.pitchWidth || "")) f.pitchWidth = pp.pitchWidth || "";
      slotData.current.B = f;
      partnerIdRef.current = partnerRecord.id;
    }
  }
  const activeName = dual && activeSlot === "B" ? nameB : nameA;

  function currentFields() {
    return {
      areas, sochangeit, strengths, areasForDevelopment, planNotes, actionPlan,
      assessmentOutcome, outcomeManuallySet, potentialPathways, cetNotes,
      pitchLength: pitchOverL, pitchWidth: pitchOverW,
    };
  }
  function fieldsFor(slot) {
    return slot === activeSlot ? currentFields() : (slotData.current[slot] || emptySlotFields());
  }
  function loadFields(f) {
    setAreas(f.areas); setSochangeit(f.sochangeit); setStrengths(f.strengths);
    setAreasForDevelopment(f.areasForDevelopment); setPlanNotes(f.planNotes); setActionPlan(f.actionPlan);
    setOutcomeManuallySet(f.outcomeManuallySet);
    setAssessmentOutcome(f.outcomeManuallySet ? f.assessmentOutcome : suggestedOutcomeFor(f.areas));
    setPotentialPathways(f.potentialPathways); setCetNotes(f.cetNotes);
    setPitchOverL(f.pitchLength); setPitchOverW(f.pitchWidth);
  }
  function switchCoach(slot) {
    if (slot === activeSlot) return;
    slotData.current = { ...slotData.current, [activeSlot]: currentFields() };
    let next = slotData.current[slot] || emptySlotFields();
    if (step === 4 && next.actionPlan.every(a => !(a || "").trim())) {
      const nyc = (next.outcomeManuallySet ? next.assessmentOutcome : suggestedOutcomeFor(next.areas)) === "Not Yet Competent";
      next = { ...next, actionPlan: generateActionPlan(next.areas, next.areasForDevelopment, next.planNotes, nyc) };
    }
    loadFields(next);
    setActiveSlot(slot);
    window.scrollTo({ top: 0 });
  }
  // Per-coach completeness: i = 2 scoring, 3 feedback (plan notes).
  function slotComplete(slot, i) {
    const f = fieldsFor(slot);
    if (i === 2) return areasAreComplete(f.areas);
    if (i === 3) return f.planNotes.trim().length > 0;
    return true;
  }
  const slotReady = (slot) => slotComplete(slot, 2) && slotComplete(slot, 3);
  // Joint sessions: both coaches should get their own feedback. If the written notes are
  // word-for-word the same, ask before submitting (copy/paste is easy to do by accident).
  const [dupPrompt, setDupPrompt] = useState(null); // "A" | "B" | "both" while the prompt is open
  const normNote = (t) => (t || "").toLowerCase().replace(/\s+/g, " ").trim();
  function identicalNoteFields() {
    const fa = fieldsFor("A"), fb = fieldsFor("B");
    const out = [];
    [["strengths", "Strengths"], ["areasForDevelopment", "Areas for development"], ["planNotes", "Plan notes"]].forEach(([k, label]) => {
      const x = normNote(fa[k]);
      if (x.length >= 10 && x === normNote(fb[k])) out.push(label);
    });
    return out;
  }
  function requestSubmitDual(which) {
    if (identicalNoteFields().length > 0) setDupPrompt(which); else submitDual(which);
  }
  function removePartner() {
    const bHasData = slotHasData(fieldsFor("B"));
    if (bHasData && !window.confirm(`Remove ${nameB} from this joint session? Anything entered for ${nameB} will be discarded.`)) return;
    if (activeSlot === "B") {
      loadFields(slotData.current.A || emptySlotFields());
      setActiveSlot("A");
    }
    slotData.current = { A: null, B: null };
    if (partnerIdRef.current && saveObservations && observations) {
      saveObservations(observations.filter(o => o.id !== partnerIdRef.current));
    }
    partnerIdRef.current = "";
    setSharedWithCoachId("");
    setSharedSearch("");
  }

  const coachSwitch = dual ? (
    <div className="flex gap-1 p-1 rounded-xl bg-slate-100 border border-slate-200" role="tablist" aria-label="Coach being assessed">
      {[["A", nameA], ["B", nameB]].map(([slot, nm]) => {
        const active = slot === activeSlot;
        const done = step === 2 ? slotComplete(slot, 2) : step === 3 ? slotComplete(slot, 3) : slotReady(slot);
        return (
          <button key={slot} type="button" role="tab" aria-selected={active} onClick={() => switchCoach(slot)}
            className={`flex-1 min-w-0 min-h-[44px] flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-sm font-semibold transition-colors ${
              active ? "bg-white text-slate-900 shadow-sm" : "text-slate-500 hover:text-slate-700"
            }`}>
            <span className="truncate">{nm}</span>
            {done ? <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0" /> : <span className="w-2 h-2 rounded-full bg-slate-300 shrink-0" />}
          </button>
        );
      })}
    </div>
  ) : null;

  function togglePathway(opt) {
    setPotentialPathways(prev => prev.includes(opt) ? prev.filter(p => p !== opt) : [...prev, opt]);
  }

  function handleSessionType(type) {
    setSessionType(type);
    setAgeGroup("");
    const defaultRole = type === "informal" ? "Technical Director / Coaching Coordinator" : "Coach Education Tutor (CET)";
    if (type !== sessionType) {
      handleRoleChange(defaultRole);
    }
  }

  function handleRoleChange(value) {
    setEducatorRole(value);
    setEducatorId("");
    setEducatorSearchQuery("");
    setNewEducatorName("");
    if (value !== "Coach Education Tutor (CET)") {
      setAssessorSignature("");
      setAutoSignature("");
    }
  }

  useEffect(() => {
    let name = "";
    if (isCetRole) {
      name = usingNewEducator ? newEducatorName.trim() : (selectedEducator?.name || "");
    } else if (isTdRole) {
      name = newEducatorName.trim();
    }
    if (!name) return;
    if (assessorSignature === "" || assessorSignature === autoSignature) {
      setAssessorSignature(name);
      setAutoSignature(name);
    }
  }, [educatorRole, educatorId, newEducatorName, selectedEducator]);

  function handleFormalCourseOptionChange(value) {
    setFormalCourseOption(value);
    if (value === "__other__") {
      setFormalCourseName("");
      setDiplomaBlock("");
      setCourseNumber("");
    } else {
      const c = courses.find(co => co.id === value);
      const newName = c ? c.title : "";
      setFormalCourseName(newName);
      setDiplomaBlock("");
      setCourseNumber("");
    }
  }

  function setArea(key, field, val) {
    setAreas(prev => ({ ...prev, [key]: { ...prev[key], [field]: val } }));
  }

  function handleSessionTopicOptionChange(value) {
    setSessionTopicOption(value);
    setSessionTopic(value === "__other__" ? "" : value);
  }

  function setSessionPlanField(key, val) {
    if (key === "numberOfPlayers" || key === "pitchLength" || key === "pitchWidth") {
      val = sanitizeAlphanumeric(val);
    }
    setSessionPlan(prev => ({ ...prev, [key]: val }));
  }

  function toggleZoneUsed(n) {
    setSessionPlan(prev => {
      if (prev.zonesUsed.includes(n)) {
        return { ...prev, zonesUsed: prev.zonesUsed.filter(z => z !== n) };
      }
      if (prev.zonesUsed.length > 0 && !zoneNeighbors(n).some(nb => prev.zonesUsed.includes(nb))) {
        return prev;
      }
      return { ...prev, zonesUsed: [...prev.zonesUsed, n].sort((a, b) => a - b) };
    });
  }

  function selectFullPitch() {
    setSessionPlan(prev => ({
      ...prev,
      zonesUsed: prev.zonesUsed.length === 18 ? [] : Array.from({ length: 18 }, (_, i) => i + 1),
    }));
  }

  function toggleThird(third) {
    const zones = third === "D3" ? [1, 2, 3, 4, 5, 6] : third === "M3" ? [7, 8, 9, 10, 11, 12] : [13, 14, 15, 16, 17, 18];
    setSessionPlan(prev => {
      const allSelected = zones.every(z => prev.zonesUsed.includes(z));
      const nextZones = allSelected
        ? prev.zonesUsed.filter(z => !zones.includes(z))
        : [...new Set([...prev.zonesUsed, ...zones])].sort((a, b) => a - b);
      return { ...prev, zonesUsed: nextZones };
    });
  }

  useEffect(() => {
    const thirdsPresent = new Set(sessionPlan.zonesUsed.map(zoneThird));
    setSessionPlan(prev => {
      const newGeo = ["D3", "M3", "F3"].filter(t => thirdsPresent.has(t));
      const same = newGeo.length === prev.pitchGeography.length && newGeo.every(g => prev.pitchGeography.includes(g));
      if (same) return prev;
      return { ...prev, pitchGeography: newGeo };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionPlan.zonesUsed]);

  function togglePitchGeography(opt) {
    setSessionPlan(prev => ({
      ...prev,
      pitchGeography: prev.pitchGeography.includes(opt) ? prev.pitchGeography.filter(g => g !== opt) : [...prev.pitchGeography, opt],
    }));
  }

  function toggleSochangeit(key) {
    setSochangeit(prev => ({ ...prev, [key]: !prev[key] }));
  }

  function toggleTypeOfSession(opt) {
    setSessionPlan(prev => ({
      ...prev,
      typeOfSession: prev.typeOfSession.includes(opt) ? prev.typeOfSession.filter(t => t !== opt) : [...prev.typeOfSession, opt],
    }));
  }

  function toggleProgressiveType(opt) {
    setSessionPlan(prev => ({
      ...prev,
      progressiveType: prev.progressiveType.includes(opt) ? prev.progressiveType.filter(t => t !== opt) : [...prev.progressiveType, opt],
    }));
  }

  function togglePppType(opt) {
    setSessionPlan(prev => ({
      ...prev,
      pppType: prev.pppType.includes(opt) ? prev.pppType.filter(t => t !== opt) : [...prev.pppType, opt],
    }));
  }

  const actionTextareaRefs = useRef([]);
  const pitchLengthRef = useRef(null);
  const pitchWidthRef = useRef(null);

  function setActionItem(idx, val) {
    setActionPlan(prev => prev.map((v, i) => i === idx ? val : v));
  }

  useEffect(() => {
    actionTextareaRefs.current.forEach(el => {
      if (el) {
        el.style.height = "auto";
        el.style.height = `${el.scrollHeight}px`;
      }
    });
  }, [actionPlan]);

  function suggestActions() {
    setActionPlan(generateActionPlan(areas, areasForDevelopment, planNotes, isNotYetCompetent));
  }

  function pullGoalsPlanFromIdp() {
    if (!selectedCoach?.idp?.goalsPlan) return;
    const text = selectedCoach.idp.goalsPlan;
    setKeyOutcomesFocus(prev => prev.trim() ? `${prev.trim()}\n\n${text}` : text);
  }

  function openIdpEditor() {
    setIdpForm(selectedCoach?.idp ? { ...emptyIdp(), ...selectedCoach.idp } : emptyIdp());
    setIdpError("");
    setShowIdpEditor(true);
  }

  function closeIdpEditor() {
    setShowIdpEditor(false);
    setIdpForm(emptyIdp());
    setIdpError("");
  }

  function setIdpField(key, val) {
    setIdpForm(prev => ({ ...prev, [key]: val }));
  }
  function setIdpNote(key, val) {
    setIdpForm(prev => ({ ...prev, cetNotes: { ...(prev.cetNotes || {}), [key]: val } }));
  }

  function handleIdpFile(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    const isDocx = /\.docx$/i.test(file.name);
    const isPdf = /\.pdf$/i.test(file.name);
    if (!isDocx && !isPdf) {
      setIdpError("Please upload a .docx or .pdf file.");
      return;
    }
    setIdpParsing(true);
    setIdpError("");
    const reader = new FileReader();
    reader.onload = async (ev) => {
      try {
        const arrayBuffer = ev.target.result;
        const text = isPdf
          ? stripAssessmentRubric(await extractPdfText(arrayBuffer), selectedCoach?.name)
          : await extractDocxText(arrayBuffer, selectedCoach?.name);
        const trimmedText = text.trim();
        // Best-effort auto-fill: only touches fields the CET hasn’t already
        // typed into, so a manually-entered value is never overwritten by
        // a heuristic guess from the document.
        const parsed = parseIdpText(trimmedText);
        setIdpForm(prev => {
          const next = { ...prev, fileName: file.name, fileText: trimmedText };
          Object.keys(parsed).forEach(key => {
            if (!prev[key] && parsed[key]) next[key] = parsed[key];
          });
          return next;
        });
      } catch (err) {
        setIdpError("Could not read this document. You can still fill in the fields manually.");
      }
      setIdpParsing(false);
    };
    reader.onerror = () => { setIdpError("Could not read this file."); setIdpParsing(false); };
    reader.readAsArrayBuffer(file);
  }

  function removeIdpFile() {
    setIdpForm(prev => ({ ...prev, fileName: "", fileText: "" }));
  }

  function saveIdpFromObservation() {
    if (!selectedCoach) return;
    saveCoaches(coaches.map(c => c.id === selectedCoach.id
      ? { ...c, idp: { ...idpForm, candidate: c.idp && c.idp.candidate, updatedAt: new Date().toISOString() } }
      : c));
    closeIdpEditor();
  }

  useEffect(() => {
    if (selectedCoach?.idp?.goalsPlan && !keyOutcomesFocus.trim()) {
      setKeyOutcomesFocus(selectedCoach.idp.goalsPlan);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [coachId]);

  useEffect(() => {
    if ((!isBDiploma(formalCourseName) && !isADiploma(formalCourseName)) || diplomaBlock || !matchedCompletedTask) return;
    let block = "";
    if (isADiploma(formalCourseName)) {
      const pct = matchedCompletedTask.attendancePercent || 0;
      if (pct > 0 && pct <= 100 / 3) block = "Block 1";
      else if (pct > 100 / 3 && pct <= 200 / 3) block = "Block 2";
      else if (pct > 200 / 3) block = "Block 3";
    } else {
      const days = Math.round(((matchedCompletedTask.attendancePercent || 0) / 100) * 9);
      if (days >= 1 && days <= 2) block = "Block 1";
      else if (days >= 3 && days <= 5) block = "Block 2";
      else if (days >= 6 && days <= 9) block = "Block 3";
    }
    if (block) setDiplomaBlock(block);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [matchedCompletedTask?.attendancePercent, formalCourseName]);

  useEffect(() => {
    if (existingObservation || usingNewCoach || !coachId || !completedTasks) return;
    const matches = completedTasks.filter(t => t.coachId === coachId && (t.courseNumber || "").trim());
    const distinctNumbers = [...new Set(matches.map(t => t.courseNumber.trim()))];
    if (distinctNumbers.length === 1) {
      const match = matches.find(t => t.courseNumber.trim() === distinctNumbers[0]);
      setCourseNumber(distinctNumbers[0]);
      const libMatch = courses.find(c => c.title === match.courseTitle);
      if (libMatch) {
        setFormalCourseOption(libMatch.id);
        setFormalCourseName(libMatch.title);
      } else if (match.courseTitle) {
        setFormalCourseOption("__other__");
        setFormalCourseName(match.courseTitle);
      }
      if (isCDiploma(match.courseTitle) && match.team && !sessionTopic.trim()) {
        const csvMatch = C_DIP_SESSION_TOPICS.find(t => t.toLowerCase() === match.team.trim().toLowerCase());
        if (csvMatch) setSessionTopic(csvMatch);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [coachId]);

  useEffect(() => {
    if (!isCDiploma(formalCourseName) || !sessionTopic || !coachingActivity) return;
    const objective = COACHING_ACTIVITY_OBJECTIVES[sessionTopic]?.[coachingActivity];
    if (objective) {
      setSessionPlan(prev => ({ ...prev, sessionObjective: objective }));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionTopic, coachingActivity]);

  useEffect(() => {
    if (step === 4 && actionPlan.every(a => !a.trim())) {
      setActionPlan(generateActionPlan(areas, areasForDevelopment, planNotes, isNotYetCompetent));
    }
  }, [step]);

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: "smooth" });
  }, [step]);

  function canProceedStep0() {
    if (!date) return false;
    if (isCetRole) {
      if (usingNewEducator) { if (!newEducatorName.trim()) return false; } else if (!educatorId) return false;
    } else {
      if (!newEducatorName.trim()) return false;
    }
    if (sessionType === "formal" && !formalCourseName.trim()) return false;
    if (sessionType === "formal" && (isBDiploma(formalCourseName) || isADiploma(formalCourseName)) && !diplomaBlock) return false;
    if (sessionType === "informal" && !ageGroup.trim()) return false;
    if (usingNewCoach) return newCoachName.trim().length > 0;
    return !!coachId;
  }

  function canProceedSessionPlan() {
    const objectiveOk = sessionPlan.sessionObjective.trim().length > 0;
    const otherFieldsOk = SESSION_PLAN_FIELDS.filter(f => f.required && f.key !== "sizeOfPitch" && f.key !== "numberOfPlayers").every(f => sessionPlan[f.key].trim().length > 0);
    const numberOfPlayersOk = sessionPlan.numberOfPlayers.trim().length > 0;
    const pitchSizeOk = sessionPlan.pitchLength.trim().length > 0 && sessionPlan.pitchWidth.trim().length > 0;
    const sessionTopicRequired = sessionType === "formal" && (isBDiploma(formalCourseName) || isADiploma(formalCourseName) || isCDiploma(formalCourseName));
    const sessionTopicOk = sessionTopicRequired ? sessionTopic.trim().length > 0 : true;
    return objectiveOk && otherFieldsOk && numberOfPlayersOk && pitchSizeOk && sessionPlan.typeOfSession.length > 0 && sessionTopicOk;
  }

  function canProceedStep1() {
    return ASSESSMENT_AREAS.every(a => {
      const score = areas[a.key].score;
      if (typeof score !== "number") return false;
      if (score <= 1 && !areas[a.key].notes.trim()) return false;
      return true;
    });
  }

  function canProceedStep3() {
    return planNotes.trim().length > 0;
  }

  // Whether step i's own required fields are filled in — reuses the same
  // validation the Next button already applies, so "complete" here means
  // exactly what it already means for advancing normally. Step 4
  // (Development Plan) has nothing required before it besides 0-3.
  function stepIsComplete(i) {
    if (i === 0) return canProceedStep0();
    if (i === 1) return canProceedSessionPlan();
    // Shared session: either coach being complete lets you move on (the other can be
    // finished later), so one coach can be submitted at a time.
    if (dual && (i === 2 || i === 3)) return slotComplete("A", i) || slotComplete("B", i);
    if (i === 2) return canProceedStep1();
    if (i === 3) return canProceedStep3();
    return true;
  }
  // The furthest step reachable by jumping ahead — the first step (from 0)
  // whose own requirements aren't yet met. Header clicks can't skip past
  // an incomplete section, matching "no jumping ahead of Next."
  function maxReachableStep() {
    let i = 0;
    while (i < steps.length - 1 && stepIsComplete(i)) i++;
    return i;
  }
  function goToStep(i) {
    if (lockEarly && i < 2) return;
    if (i <= Math.max(step, maxReachableStep())) {
      if (i !== step) autoSaveDraft();
      setStep(i);
    }
  }

  function canSave() {
    return planNotes.trim().length > 0;
  }

  const autoSaveDraftIdRef = useRef(null);

  function canSaveDraft() {
    if (usingNewCoach) return newCoachName.trim().length > 0;
    return !!coachId;
  }

  function draftEducatorName() {
    return isCetRole
      ? (usingNewEducator ? newEducatorName.trim() : (selectedEducator?.name || ""))
      : newEducatorName.trim();
  }
  // Creates a brand-new educator once (if one was typed in) and returns the name.
  function commitEducator() {
    if (isCetRole) {
      let n = selectedEducator?.name;
      if (usingNewEducator) {
        const ne = { id: uid(), name: tidyPersonName(newEducatorName) };
        saveEducators([...educators, ne]);
        n = ne.name;
      }
      return n;
    }
    return newEducatorName.trim();
  }
  // One coach's observation record out of the shared form. A is the coach being
  // observed; B is the second coach (marked sharedSecond so it reopens at scoring).
  function dualRecord(slot, status, educatorName) {
    const f = fieldsFor(slot);
    const isA = slot === "A";
    if (!sharedIdRef.current) sharedIdRef.current = uid();
    let id;
    if (isA) {
      id = autoSaveDraftIdRef.current || existingObservation?.id || uid();
      autoSaveDraftIdRef.current = id;
    } else {
      if (!partnerIdRef.current) partnerIdRef.current = uid();
      id = partnerIdRef.current;
    }
    const highly = areasTotal(f.areas) >= HIGHLY_COMPETENT_THRESHOLD;
    const plan = isA ? sessionPlan : {
      ...sessionPlan,
      pitchLength: (f.pitchLength || "").trim() || sessionPlan.pitchLength,
      pitchWidth: (f.pitchWidth || "").trim() || sessionPlan.pitchWidth,
    };
    const submitted = status === "submitted";
    return {
      id,
      status,
      coachId: isA ? coachId : sharedWithCoachId,
      coachName: isA ? (selectedCoach?.name || "") : (sharedPartner?.name || ""),
      coachEducatorName: educatorName,
      educatorRole,
      date,
      memberFederation,
      sessionType,
      formalCourseName: sessionType === "formal" ? formalCourseName.trim() : "",
      diplomaBlock: sessionType === "formal" && (isBDiploma(formalCourseName) || isADiploma(formalCourseName)) ? diplomaBlock : "",
      courseNumber: sessionType === "formal" && (isCDiploma(formalCourseName) || isBDiploma(formalCourseName) || isADiploma(formalCourseName)) ? courseNumber.trim() : "",
      ageGroup: ageGroup.trim(),
      keyOutcomesFocus: keyOutcomesFocus.trim(),
      sessionTopic: sessionTopic.trim(),
      coachingActivity: coachingActivity.trim(),
      sessionPlan: plan,
      areas: f.areas,
      sochangeit: f.sochangeit,
      strengths: f.strengths.trim(),
      areas_feedback: f.areasForDevelopment.trim(),
      planNotes: f.planNotes.trim(),
      actionPlan: submitted ? f.actionPlan.map(a => (a || "").trim()) : f.actionPlan,
      assessmentOutcome: f.assessmentOutcome || suggestedOutcomeFor(f.areas) || "",
      potentialPathways: highly ? f.potentialPathways : [],
      diplomaThreshold: threshold,
      assessorSignature: assessorSignature.trim(),
      cetNotes: f.cetNotes.trim(),
      sharedSessionId: sharedIdRef.current,
      sharedWithCoachId: isA ? sharedWithCoachId : coachId,
      sharedWithName: isA ? nameB : nameA,
      ...(isA ? {} : { sharedSecond: true }),
      ...(submitted ? {} : { savedAt: new Date().toISOString() }),
    };
  }
  // The second coach is only written once something has been entered for them (or
  // they were saved before), so an untouched partner doesn't clutter Drafts.
  const partnerWorthSaving = () => slotHasData(fieldsFor("B")) || !!partnerIdRef.current;
  function autoSaveDual() {
    if (!saveObservations || !observations || !coachId) return;
    const edu = draftEducatorName();
    const recs = [dualRecord("A", "draft", edu)];
    if (partnerWorthSaving()) recs.push(dualRecord("B", "draft", edu));
    saveObservations(upsertMany(observations, recs));
  }
  // which: "A" | "B" | "both". Whoever isn't submitted is saved as a draft, so nothing is lost.
  function submitDual(which) {
    const edu = commitEducator();
    const A = dualRecord("A", which === "B" ? "draft" : "submitted", edu);
    const B = dualRecord("B", which === "A" ? "draft" : "submitted", edu);
    if (which === "B") onSaved(B, [A]); else onSaved(A, [B]);
  }
  function saveAndReturnDual() {
    const edu = draftEducatorName();
    onSaved(dualRecord("A", "draft", edu), partnerWorthSaving() ? [dualRecord("B", "draft", edu)] : []);
  }

  function autoSaveDraft() {
    if (dual) { autoSaveDual(); return; }
    if (!saveObservations || !observations) return;
    if (!coachId && !newCoachName.trim()) return;

    const draftId = autoSaveDraftIdRef.current || (existingObservation ? existingObservation.id : uid());

    const educatorName = isCetRole
      ? (usingNewEducator ? newEducatorName.trim() : (selectedEducator?.name || ""))
      : newEducatorName.trim();

    const obsData = {
      id: draftId,
      status: "draft",
      coachId: usingNewCoach ? null : coachId,
      coachName: usingNewCoach ? newCoachName.trim() : (selectedCoach?.name || ""),
      coachEducatorName: educatorName,
      educatorRole,
      date,
      memberFederation,
      sessionType,
      formalCourseName: sessionType === "formal" ? formalCourseName.trim() : "",
      diplomaBlock: sessionType === "formal" && (isBDiploma(formalCourseName) || isADiploma(formalCourseName)) ? diplomaBlock : "",
      courseNumber: sessionType === "formal" && (isCDiploma(formalCourseName) || isBDiploma(formalCourseName) || isADiploma(formalCourseName)) ? courseNumber.trim() : "",
      ageGroup: ageGroup.trim(),
      keyOutcomesFocus: keyOutcomesFocus.trim(),
      sessionTopic: sessionTopic.trim(),
      coachingActivity: coachingActivity.trim(),
      sessionPlan,
      areas,
      sochangeit,
      strengths: strengths.trim(),
      areas_feedback: areasForDevelopment.trim(),
      planNotes: planNotes.trim(),
      actionPlan,
      assessmentOutcome: assessmentOutcome || suggestedOutcome || "",
      potentialPathways: isHighlyCompetent ? potentialPathways : [],
      diplomaThreshold: threshold,
      assessorSignature: assessorSignature.trim(),
      cetNotes: cetNotes.trim(),
      ...sharedFields(),
      savedAt: new Date().toISOString(),
    };

    autoSaveDraftIdRef.current = draftId;
    const existingIndex = observations.findIndex(o => o.id === draftId);
    if (existingIndex !== -1) {
      saveObservations(observations.map(o => o.id === draftId ? obsData : o));
    } else {
      saveObservations([...observations, obsData]);
    }
  }

  function handleNext() {
    autoSaveDraft();
    setStep(s => s + 1);
  }

  function buildObservation(status) {
    let finalCoachId = coachId;
    let finalCoachName = selectedCoach?.name;
    if (usingNewCoach) {
      const nc = { id: uid(), name: tidyPersonName(newCoachName), club: tidyCourseText(newCoachClub), level: "" };
      saveCoaches([...coaches, nc]);
      finalCoachId = nc.id;
      finalCoachName = nc.name;
    }
    let finalEducatorName;
    if (isCetRole) {
      finalEducatorName = selectedEducator?.name;
      if (usingNewEducator) {
        const ne = { id: uid(), name: tidyPersonName(newEducatorName) };
        saveEducators([...educators, ne]);
        finalEducatorName = ne.name;
      }
    } else {
      finalEducatorName = newEducatorName.trim();
    }
    return {
      id: existingObservation ? existingObservation.id : (autoSaveDraftIdRef.current || uid()),
      status,
      coachId: finalCoachId,
      coachName: finalCoachName,
      coachEducatorName: finalEducatorName,
      educatorRole,
      date,
      memberFederation,
      sessionType,
      formalCourseName: sessionType === "formal" ? formalCourseName.trim() : "",
      diplomaBlock: sessionType === "formal" && (isBDiploma(formalCourseName) || isADiploma(formalCourseName)) ? diplomaBlock : "",
      courseNumber: sessionType === "formal" && (isCDiploma(formalCourseName) || isBDiploma(formalCourseName) || isADiploma(formalCourseName)) ? courseNumber.trim() : "",
      ageGroup: ageGroup.trim(),
      keyOutcomesFocus: keyOutcomesFocus.trim(),
      sessionTopic: sessionTopic.trim(),
      coachingActivity: coachingActivity.trim(),
      sessionPlan,
      areas,
      sochangeit,
      strengths: strengths.trim(),
      areas_feedback: areasForDevelopment.trim(),
      planNotes: planNotes.trim(),
      actionPlan: actionPlan.map(a => a.trim()),
      assessmentOutcome: assessmentOutcome || suggestedOutcome || "",
      potentialPathways: isHighlyCompetent ? potentialPathways : [],
      diplomaThreshold: threshold,
      assessorSignature: assessorSignature.trim(),
      cetNotes: cetNotes.trim(),
      ...sharedFields(),
    };
  }

  function handleSaveAndReturn() {
    if (dual) { saveAndReturnDual(); return; }
    onSaved(buildObservation("draft"));
  }

  function handleSaveAndSubmit() {
    onSaved(buildObservation("submitted"));
  }

  const steps = ["Session Details", "Session Plan", "Assessment Scoring", "Feedback", "Development Plan"];

  return (
    <div className={`space-y-5 ${step === 2 ? (notesOpen ? "pb-52" : "pb-16") : ""}`}>
      <div className="flex items-center justify-between">
        <h2 className="text-xl font-bold text-slate-900">{isEditing ? "Edit Observation" : "New Observation"}</h2>
        <button onClick={onCancel} className="text-sm text-slate-500 hover:text-slate-600 flex items-center gap-1">
          <X className="w-4 h-4" /> Cancel
        </button>
      </div>

      {isEditing && (
        <div className="bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 flex items-center gap-2">
          <Clock className="w-4 h-4 text-amber-600 shrink-0" />
          <p className="text-sm text-amber-800">
            {existingObservation.status === "submitted"
              ? "You're editing a previously submitted report (reopened by an admin). Use Save & Submit to save your changes back to History."
              : "You're editing a saved draft. Use Save & Submit when it's ready to go into History."}
          </p>
        </div>
      )}

      <div className="flex items-center gap-2">
        {steps.map((s, i) => {
          const reachable = i <= Math.max(step, maxReachableStep()) && !(lockEarly && i < 2);
          return (
            <div key={s} className="flex items-center gap-2 flex-1">
              <button type="button" onClick={() => goToStep(i)} disabled={!reachable} title={reachable ? `Go to ${s}` : `Complete earlier sections first`}
                className={`w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold shrink-0 transition-colors ${
                  i < step ? "bg-emerald-500 text-white hover:bg-emerald-600" : i === step ? "bg-slate-900 text-white" : reachable ? "bg-slate-200 text-slate-500 hover:bg-slate-300 cursor-pointer" : "bg-slate-100 text-slate-300 cursor-not-allowed"
                }`}>
                {i < step ? <Check className="w-3.5 h-3.5" /> : i + 1}
              </button>
              <button type="button" onClick={() => goToStep(i)} disabled={!reachable}
                className={`text-xs font-medium ${i === step ? "text-slate-900" : reachable ? "text-slate-500 hover:text-slate-700" : "text-slate-300 cursor-not-allowed"} hidden sm:block`}>
                {s}
              </button>
              {i < steps.length - 1 && <div className="flex-1 h-px bg-slate-200" />}
            </div>
          );
        })}
      </div>

      <div className="bg-white rounded-xl border border-slate-200 p-5">
        {step === 0 && (
          <div className="space-y-4">
            <div>
              <label className="text-xs font-medium text-slate-500 mb-1.5 block">Member Federation</label>
              <select value={memberFederation} onChange={e => setMemberFederation(e.target.value)} className="w-full border border-slate-300 rounded-lg px-3 py-2.5 text-sm bg-white">
                {MEMBER_FEDERATIONS.map(mf => <option key={mf.key} value={mf.key}>{mf.label}</option>)}
              </select>
              <p className="text-xs text-slate-500 mt-1">Sets the logo shown on this report's PDF export.</p>
            </div>

            {sessionType === "formal" && (
              <div>
                <label className="text-xs font-medium text-slate-500 mb-1.5 block">Course / qualification name</label>
                <select value={formalCourseOption} onChange={e => handleFormalCourseOptionChange(e.target.value)} className="w-full border border-slate-300 rounded-lg px-3 py-2.5 text-sm bg-white">
                  <option value="">Select from Course Library...</option>
                  {courses.filter(c => memberFederation === "FA" || !isADiploma(c.title)).map(c => <option key={c.id} value={c.id}>{c.title}</option>)}
                  <option value="__other__">Other (type your own)</option>
                </select>
                {formalCourseOption === "__other__" && (
                  <input value={formalCourseName} onChange={e => setFormalCourseName(e.target.value)} onBlur={() => setFormalCourseName(tidyCourseText(formalCourseName))} placeholder="Custom qualification / course name"
                    className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm mt-2" />
                )}
                {(isCDiploma(formalCourseName) || isBDiploma(formalCourseName) || isADiploma(formalCourseName)) && (
                  <div className="mt-2">
                    <label className="text-xs font-medium text-slate-500 mb-1.5 block">Course Number / Name</label>
                    {(() => {
                      // Courses already running for this Member Federation at this level.
                      const lvl = t => isCDiploma(t) ? "C" : isBDiploma(t) ? "B" : isADiploma(t) ? "A" : "";
                      const want = lvl(formalCourseName);
                      const counts = {};
                      (completedTasks || []).forEach(t => {
                        const cn = (t.courseNumber || "").trim();
                        if (!cn || lvl(t.courseTitle) !== want) return;
                        if ((t.memberFederation || DEFAULT_MEMBER_FEDERATION) !== memberFederation) return;
                        const k = cnKey(cn);
                        if (!counts[k]) counts[k] = { label: cn, n: 0 };
                        counts[k].n += 1;
                      });
                      const opts = Object.keys(counts).sort((a, b) => counts[a].label.localeCompare(counts[b].label, undefined, { numeric: true }));
                      const cur = courseNumber.trim();
                      const selVal = opts.includes(cnKey(cur)) ? cnKey(cur) : (courseNumOther || cur ? "__other__" : "");
                      return (
                        <>
                          {opts.length > 0 && (
                            <select value={selVal}
                              onChange={e => { const v = e.target.value; if (v === "__other__") { setCourseNumOther(true); setCourseNumber(""); } else { setCourseNumOther(false); setCourseNumber(v ? counts[v].label : ""); } }}
                              className="w-full border border-slate-300 rounded-lg px-3 py-2.5 text-sm bg-white">
                              <option value="">Select a course...</option>
                              {opts.map(o => <option key={o} value={o}>{counts[o].label} ({counts[o].n} coach{counts[o].n === 1 ? "" : "es"})</option>)}
                              <option value="__other__">Other (type your own)</option>
                            </select>
                          )}
                          {(opts.length === 0 || selVal === "__other__") && (
                            <input value={courseNumber} onChange={e => setCourseNumber(e.target.value)} onBlur={() => setCourseNumber(tidyCourseText(courseNumber))}
                              placeholder={isCDiploma(formalCourseName) ? "e.g. 165" : "e.g. 240"}
                              className={`w-full border border-slate-300 rounded-lg px-3 py-2 text-sm ${opts.length > 0 ? "mt-2" : ""}`} />
                          )}
                          {opts.length === 0 && <p className="text-xs text-slate-500 mt-1">No {want} Diploma courses for this federation in Coaches Progress yet — type the number or name.</p>}
                        </>
                      );
                    })()}
                    {courseNumber.trim() && (
                      <p className="text-xs text-slate-500 mt-1">
                        {(() => {
                          const candidateName = usingNewCoach ? (newCoachName.trim() || "this coach") : (selectedCoach?.name || "this coach");
                          const sn = usingNewCoach || !coachId
                            ? 1
                            : computeSessionNumber(observations, coachId, courseNumber, existingObservation ? existingObservation.id : "__preview__", date);
                          return `This will be recorded as Session ${sn} for ${candidateName} on Course #${courseNumber.trim()}.`;
                        })()}
                      </p>
                    )}
                  </div>
                )}
                {threshold !== null && (
                  <p className="text-xs text-slate-500 mt-1.5">Minimum passing score for this qualification: {threshold}/{MAX_TOTAL_SCORE}</p>
                )}
              </div>
            )}

            {sessionType === "formal" && (isBDiploma(formalCourseName) || isADiploma(formalCourseName)) && (
              <div>
                <label className="text-xs font-medium text-slate-500 mb-1.5 block">
                  Diploma Block <span className="text-red-500">*</span>
                </label>
                <select value={diplomaBlock} onChange={e => setDiplomaBlock(e.target.value)}
                  className="w-full border border-slate-300 rounded-lg px-3 py-2.5 text-sm bg-white">
                  <option value="">Select block...</option>
                  {(isADiploma(formalCourseName) ? (diplomaBlock === LEGACY_A_BLOCK ? [...DIPLOMA_BLOCK_OPTIONS_A, LEGACY_A_BLOCK] : DIPLOMA_BLOCK_OPTIONS_A) : DIPLOMA_BLOCK_OPTIONS_B).map(opt => (
                    <option key={opt} value={opt}>{opt}</option>
                  ))}
                </select>
                {!diplomaBlock && (
                  <p className="text-xs text-red-500 mt-1">Required for B/A Diploma courses.</p>
                )}
                {(isBDiploma(formalCourseName) || isADiploma(formalCourseName)) && diplomaBlock && matchedCompletedTask && (
                  <p className="text-xs text-slate-500 mt-1">Auto-filled from attendance on file — change it above if needed.</p>
                )}
              </div>
            )}

            <div>
              <label className="text-[10px] font-bold uppercase tracking-wide text-indigo-600 mb-1.5 block">Coach being observed</label>
              {selectedCoach ? (
                <div className="flex items-center justify-between border border-slate-300 rounded-lg px-3 py-2.5 bg-slate-50">
                  <div>
                    <p className="text-sm font-medium text-slate-800">{selectedCoach.name}</p>
                    <div className="flex items-center gap-2">
                      {selectedCoach.club && <p className="text-xs text-slate-500">{selectedCoach.club}</p>}
                      {selectedCoach.faNumber && (
                        <span className="text-xs font-semibold text-indigo-700 bg-indigo-50 border border-indigo-200 px-1.5 py-0.5 rounded">FA: {selectedCoach.faNumber}</span>
                      )}
                    </div>
                  </div>
                  <button onClick={() => { setCoachId(""); setCoachSearchQuery(""); }} className="text-xs font-semibold text-indigo-600 hover:text-indigo-700">Change</button>
                </div>
              ) : usingNewCoach ? (
                <div className="border border-slate-300 rounded-lg px-3 py-2.5 bg-slate-50 flex items-center justify-between">
                  <p className="text-sm text-slate-600">Adding a new coach below</p>
                  <button onClick={() => { setCoachId(""); setCoachSearchQuery(""); }} className="text-xs font-semibold text-indigo-600 hover:text-indigo-700">Search instead</button>
                </div>
              ) : (
                <div className="relative">
                  <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    value={coachSearchQuery}
                    onChange={e => { setCoachSearchQuery(e.target.value); setCoachDropdownOpen(true); }}
                    onFocus={() => setCoachDropdownOpen(true)}
                    onBlur={() => setTimeout(() => setCoachDropdownOpen(false), 150)}
                    placeholder="Search for a coach by name..."
                    className="w-full border border-slate-300 rounded-lg pl-9 pr-3 py-2.5 text-sm"
                  />
                  {coachDropdownOpen && (
                    <div className="absolute z-20 mt-1 w-full bg-white border border-slate-200 rounded-lg shadow-md max-h-56 overflow-y-auto">
                      {(() => {
                        const q = coachSearchQuery.trim().toLowerCase();
                        const matches = [...coachesForPicker]
                          .sort((a, b) => a.name.localeCompare(b.name))
                          .filter(c => !q || c.name.toLowerCase().split(/\s+/).some(part => part.includes(q)));
                        return (
                          <>
                            {courseCoachIds && (
                              <div className="flex items-center justify-between gap-2 px-3 py-1.5 bg-indigo-50 border-b border-indigo-100 text-xs text-indigo-800">
                                <span>{courseFilterOn ? `Only coaches on Course #${courseNumberTrim} (${coachesForPicker.length})` : "Showing all coaches"}</span>
                                <button type="button" onMouseDown={() => setShowAllCoaches(v => !v)} className="font-semibold underline shrink-0">{courseFilterOn ? "Show all" : "Course only"}</button>
                              </div>
                            )}
                            {matches.length === 0 ? (
                              <p className="px-3 py-2.5 text-sm text-slate-500">{courseFilterOn && !coachSearchQuery.trim() ? `No coaches are on Course #${courseNumberTrim} in Coaches Progress yet.` : `No coaches match "${coachSearchQuery}".`}</p>
                            ) : (
                              matches.map(c => (
                                <button key={c.id} onMouseDown={() => { setCoachId(c.id); setCoachSearchQuery(c.name); setCoachDropdownOpen(false); }}
                                  className="w-full text-left px-3 py-2 hover:bg-slate-50 text-sm border-b border-slate-50 last:border-0">
                                  <span className="font-medium text-slate-800">{c.name}</span>
                                  {c.club && <span className="text-xs text-slate-500 ml-1.5">({c.club})</span>}
                                  {c.faNumber && <span className="text-xs text-indigo-600 ml-1.5">FA: {c.faNumber}</span>}
                                </button>
                              ))
                            )}
                            <button onMouseDown={() => { setCoachId("__new__"); setCoachDropdownOpen(false); }}
                              className="w-full text-left px-3 py-2 text-sm font-semibold text-indigo-600 hover:bg-indigo-50 border-t border-slate-100">
                              + Add a new coach
                            </button>
                          </>
                        );
                      })()}
                    </div>
                  )}
                </div>
              )}
            </div>

            {usingNewCoach && (
              <div className="grid grid-cols-2 gap-3 pl-3 border-l-2 border-slate-100">
                <input value={newCoachName} onChange={e => setNewCoachName(e.target.value)} onBlur={() => setNewCoachName(tidyPersonName(newCoachName))} placeholder="New coach name" className="border border-slate-300 rounded-lg px-3 py-2 text-sm" />
                <input value={newCoachClub} onChange={e => setNewCoachClub(e.target.value)} onBlur={() => setNewCoachClub(tidyCourseText(newCoachClub))} placeholder="Club / Team" className="border border-slate-300 rounded-lg px-3 py-2 text-sm" />
              </div>
            )}

            {!(seed && !existingObservation) && !usingNewCoach && (
              <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5">
                <label className="text-[10px] font-bold uppercase tracking-wide text-indigo-600 mb-1.5 block">Joint session (optional)</label>
                {sharedPartner ? (
                  <div className="flex items-center justify-between border border-slate-300 rounded-lg px-3 py-2 bg-white">
                    <p className="text-sm font-medium text-slate-800">{sharedPartner.name}{sharedPartner.club && <span className="text-xs text-slate-500 ml-1.5">({sharedPartner.club})</span>}</p>
                    <button type="button" onClick={removePartner} className="text-xs font-semibold text-indigo-600 hover:text-indigo-700">Remove</button>
                  </div>
                ) : (
                  <div className="relative">
                    <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      value={sharedSearch}
                      onChange={e => { setSharedSearch(e.target.value); setSharedOpen(true); }}
                      onFocus={() => setSharedOpen(true)}
                      onBlur={() => setTimeout(() => setSharedOpen(false), 150)}
                      placeholder="Second coach in this session..."
                      className="w-full border border-slate-300 rounded-lg pl-9 pr-3 py-2.5 text-sm bg-white"
                    />
                    {sharedOpen && (
                      <div className="absolute z-20 mt-1 w-full bg-white border border-slate-200 rounded-lg shadow-md max-h-56 overflow-y-auto">
                        {(() => {
                          const q = sharedSearch.trim().toLowerCase();
                          const matches = [...coachesForPicker]
                            .filter(c => c.id !== coachId)
                            .sort((a, b) => a.name.localeCompare(b.name))
                            .filter(c => !q || c.name.toLowerCase().split(/\s+/).some(part => part.includes(q)));
                          return matches.length === 0
                            ? <p className="px-3 py-2.5 text-sm text-slate-500">No coaches match "{sharedSearch}".</p>
                            : matches.map(c => (
                              <button key={c.id} type="button" onMouseDown={() => { setSharedWithCoachId(c.id); setSharedSearch(""); setSharedOpen(false); }}
                                className="w-full text-left px-3 py-2 hover:bg-slate-50 text-sm border-b border-slate-50 last:border-0">
                                <span className="font-medium text-slate-800">{c.name}</span>
                                {c.club && <span className="text-xs text-slate-500 ml-1.5">({c.club})</span>}
                              </button>
                            ));
                        })()}
                      </div>
                    )}
                  </div>
                )}
                <p className="text-xs text-slate-500 mt-1.5">Two coaches delivering this session together? Pick the second coach. When you submit this report, their observation opens with the session details already filled in. Each coach keeps their own scores and feedback.</p>
              </div>
            )}

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-xs font-medium text-slate-500 mb-1.5 block">Role</label>
                <select value={educatorRole} onChange={e => handleRoleChange(e.target.value)} className="w-full border border-slate-300 rounded-lg px-3 py-2.5 text-sm bg-white">
                  {roleOptions.map(r => <option key={r} value={r}>{r}</option>)}
                </select>
              </div>
              <div>
                <label className="text-xs font-medium text-slate-500 mb-1.5 block">Date of observation</label>
                <input type="date" value={date} onChange={e => setDate(e.target.value)} className="w-full border border-slate-300 rounded-lg px-3 py-2.5 text-sm" />
              </div>
            </div>

            <div>
              <label className="text-[10px] font-bold uppercase tracking-wide text-indigo-600 mb-1.5 block">
                {isCetRole ? "Coach Education Tutor (CET)" : "Technical Director / Coaching Coordinator"}
              </label>
              {isCetRole ? (
                selectedEducator ? (
                  <div className="flex items-center justify-between border border-slate-300 rounded-lg px-3 py-2.5 bg-slate-50">
                    <p className="text-sm font-medium text-slate-800">{selectedEducator.name}</p>
                    <button onClick={() => { setEducatorId(""); setEducatorSearchQuery(""); }} className="text-xs font-semibold text-indigo-600 hover:text-indigo-700">Change</button>
                  </div>
                ) : usingNewEducator ? (
                  <div className="space-y-2">
                    <div className="border border-slate-300 rounded-lg px-3 py-2.5 bg-slate-50 flex items-center justify-between">
                      <p className="text-sm text-slate-600">Adding a new tutor below</p>
                      <button onClick={() => { setEducatorId(""); setEducatorSearchQuery(""); }} className="text-xs font-semibold text-indigo-600 hover:text-indigo-700">Search instead</button>
                    </div>
                    <input value={newEducatorName} onChange={e => setNewEducatorName(e.target.value)} placeholder="New tutor name"
                      className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm" />
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    <div className="relative">
                      <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        value={educatorSearchQuery}
                        onChange={e => { setEducatorSearchQuery(e.target.value); setEducatorDropdownOpen(true); }}
                        onFocus={() => setEducatorDropdownOpen(true)}
                        onBlur={() => setTimeout(() => setEducatorDropdownOpen(false), 150)}
                        placeholder="Search for a CET by name..."
                        className="w-full border border-slate-300 rounded-lg pl-9 pr-3 py-2.5 text-sm"
                      />
                      {educatorDropdownOpen && (
                        <div className="absolute z-20 mt-1 w-full bg-white border border-slate-200 rounded-lg shadow-md max-h-56 overflow-y-auto">
                          {(() => {
                            const q = educatorSearchQuery.trim().toLowerCase();
                            const allMatches = [...educators]
                              .sort((a, b) => a.name.localeCompare(b.name))
                              .filter(e => !q || e.name.toLowerCase().split(/\s+/).some(part => part.includes(q)));
                            const proposedMatch = proposedCetName
                              ? allMatches.find(e => e.name.trim().toLowerCase() === proposedCetName.toLowerCase())
                              : null;
                            const restMatches = proposedMatch ? allMatches.filter(e => e.id !== proposedMatch.id) : allMatches;
                            const orderedMatches = proposedMatch ? [proposedMatch, ...restMatches] : restMatches;
                            return (
                              <>
                                {orderedMatches.length === 0 ? (
                                  <p className="px-3 py-2.5 text-sm text-slate-500">No CETs match "{educatorSearchQuery}".</p>
                                ) : (
                                  orderedMatches.map(e => (
                                    <button key={e.id} onMouseDown={() => { setEducatorId(e.id); setEducatorSearchQuery(e.name); setEducatorDropdownOpen(false); }}
                                      className="w-full text-left px-3 py-2 hover:bg-slate-50 text-sm border-b border-slate-50 last:border-0">
                                      <span className="font-medium text-slate-800"><CetName name={e.name} /></span>
                                    </button>
                                  ))
                                )}
                                {proposedCetName && !proposedMatch && (
                                  <button onMouseDown={() => { setEducatorId("__new__"); setNewEducatorName(proposedCetName); setEducatorDropdownOpen(false); }}
                                    className="w-full text-left px-3 py-2 text-sm font-semibold text-indigo-600 hover:bg-indigo-50 border-t border-slate-100">
                                    + Add {proposedCetName}
                                  </button>
                                )}
                                <button onMouseDown={() => { setEducatorId("__new__"); setEducatorDropdownOpen(false); }}
                                  className="w-full text-left px-3 py-2 text-sm font-semibold text-indigo-600 hover:bg-indigo-50 border-t border-slate-100">
                                  + Add a new tutor
                                </button>
                              </>
                            );
                          })()}
                        </div>
                      )}
                    </div>
                  </div>
                )
              ) : (
                <input value={newEducatorName} onChange={e => setNewEducatorName(e.target.value)} onBlur={() => setNewEducatorName(tidyPersonName(newEducatorName))} placeholder="Name"
                  className="w-full border border-slate-300 rounded-lg px-3 py-2.5 text-sm" />
              )}
            </div>

            {(() => {
              if (sessionType !== "formal" || !selectedEducator) return null;
              const need = requiredCetLevelFor(formalCourseName);
              const has = cetLevelOf(selectedEducator.name);
              if (!need || !has || cetLevelRank(has) >= cetLevelRank(need)) return null;
              const needLabel = (CET_PRESENT_LEVELS.find(l => l.key === need) || {}).label;
              return <p className="text-xs bg-amber-50 border border-amber-200 text-amber-800 rounded-lg px-3 py-2">⚠ {selectedEducator.name} is marked as able to present up to level {has}, but this is a {needLabel} course.</p>;
            })()}

            <div>
              <label className="text-xs font-medium text-slate-500 mb-1.5 block">Session type</label>
              <div className="grid grid-cols-2 gap-3">
                <button onClick={() => handleSessionType("formal")}
                  className={`text-left p-3 rounded-lg border-2 transition-colors ${sessionType === "formal" ? "border-slate-900 bg-slate-50" : "border-slate-200"}`}>
                  <p className="text-sm font-semibold text-slate-800">Formal course session</p>
                  <p className="text-xs text-slate-500">Part of a formal qualification / course assessment</p>
                </button>
                <button onClick={() => handleSessionType("informal")}
                  className={`text-left p-3 rounded-lg border-2 transition-colors ${sessionType === "informal" ? "border-slate-900 bg-slate-50" : "border-slate-200"}`}>
                  <p className="text-sm font-semibold text-slate-800">Informal club session</p>
                  <p className="text-xs text-slate-500">A regular session observed at the coach's club</p>
                </button>
              </div>
            </div>

            <div>
              <label className="text-xs font-medium text-slate-500 mb-1.5 block">
                Age group / context {sessionType === "informal" && <span className="text-red-500">*</span>}
              </label>
              <select value={(sessionType === "formal" ? FORMAL_CONTEXT_OPTIONS : AGE_GROUP_OPTIONS).includes(ageGroup) ? ageGroup : ""} onChange={e => setAgeGroup(e.target.value)}
                className="w-full border border-slate-300 rounded-lg px-3 py-2.5 text-sm bg-white">
                <option value="">{sessionType === "formal" ? "Select players or coaches..." : "Select age group..."}</option>
                {(sessionType === "formal" ? FORMAL_CONTEXT_OPTIONS : AGE_GROUP_OPTIONS).map(opt => <option key={opt} value={opt}>{opt}</option>)}
              </select>
              {sessionType === "informal" && !ageGroup.trim() && (
                <p className="text-xs text-red-500 mt-1">Required for informal club sessions.</p>
              )}
            </div>

            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="text-xs font-medium text-slate-500 block">Key Outcomes Focus (from IDP)</label>
                {selectedCoach && !usingNewCoach && (
                  <button type="button" onClick={() => showIdpEditor ? closeIdpEditor() : openIdpEditor()} className="text-xs font-semibold text-sky-700 hover:text-sky-800">
                    {showIdpEditor ? "Close" : idpHasContent(selectedCoach?.idp) ? "Edit IDP" : "Upload IDP"}
                  </button>
                )}
              </div>
              {idpHasContent(selectedCoach?.idp) && !showIdpEditor && (
                <div className="rounded-lg border border-sky-200 bg-sky-50 p-3 mb-2">
                  <div className="flex items-center justify-between mb-1.5">
                    <p className="text-xs font-semibold text-sky-800">Linked from {selectedCoach.name}'s IDP</p>
                    {selectedCoach.idp.goalsPlan && (
                      <button onClick={pullGoalsPlanFromIdp} className="text-xs font-semibold text-sky-700 hover:text-sky-800">Use Goals/Plan →</button>
                    )}
                  </div>
                  {selectedCoach.idp.goalsPlan && <p className="text-xs text-slate-600 whitespace-pre-wrap mb-1"><strong className="underline">Goals/Plan:</strong> {selectedCoach.idp.goalsPlan}</p>}
                  {selectedCoach.idp.performanceGap && <p className="text-xs text-slate-600 whitespace-pre-wrap mb-1"><strong className="underline">Performance Gap:</strong> {selectedCoach.idp.performanceGap}</p>}
                  {selectedCoach.idp.strengths && <p className="text-xs text-slate-600 whitespace-pre-wrap"><strong className="underline">Strengths:</strong> {selectedCoach.idp.strengths}</p>}
                  {!selectedCoach.idp.goalsPlan && !selectedCoach.idp.performanceGap && !selectedCoach.idp.strengths && stripAssessmentRubric(selectedCoach.idp.fileText, selectedCoach.name) && (
                    <div className="text-xs text-slate-600"><IdpNotes text={selectedCoach.idp.fileText} limit={300} coachName={selectedCoach.name} /></div>
                  )}
                  <CetIdpNotes idp={selectedCoach.idp} />
                  {selectedCoach.idp.goalsPlan && (
                    <p className="text-xs text-sky-600 mt-1.5 italic">Goals/Plan auto-fills the field below whenever it's empty.</p>
                  )}
                </div>
              )}
              {showIdpEditor && selectedCoach && (
                <div className="rounded-lg border border-sky-200 bg-sky-50 p-3 mb-2 space-y-3">
                  <p className="text-xs font-semibold text-sky-800">Individual Development Plan — {selectedCoach.name}</p>
                  <div className="grid sm:grid-cols-3 gap-2">
                    <input value={idpForm.yearsCoaching} onChange={e => setIdpField("yearsCoaching", e.target.value)} placeholder="Years Coaching"
                      className="border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs bg-white" />
                    <input value={idpForm.qualifications} onChange={e => setIdpField("qualifications", e.target.value)} placeholder="Qualifications"
                      className="border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs bg-white" />
                    <input value={idpForm.mentor} onChange={e => setIdpField("mentor", e.target.value)} placeholder="Mentor"
                      className="border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs bg-white" />
                  </div>
                  <div>
                    <label className="text-xs font-medium text-sky-800 mb-1 block">Strengths</label>
                    <textarea value={idpForm.strengths} onChange={e => setIdpField("strengths", e.target.value)} rows={2}
                      className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs bg-white" />
                  </div>
                  <div>
                    <label className="text-xs font-medium text-sky-800 mb-1 block">Performance Gap</label>
                    <textarea value={idpForm.performanceGap} onChange={e => setIdpField("performanceGap", e.target.value)} rows={2}
                      className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs bg-white" />
                  </div>
                  <div>
                    <label className="text-xs font-medium text-sky-800 mb-1 block">Goals / Plan (planned outcomes — links to Key Outcomes Focus)</label>
                    <textarea value={idpForm.goalsPlan} onChange={e => setIdpField("goalsPlan", e.target.value)} rows={3}
                      className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs bg-white" />
                  </div>
                  <CetIdpNoteFields form={idpForm} setNote={setIdpNote} />
                  <div>
                    <label className="text-xs font-medium text-sky-800 mb-1 block">Upload IDP document (.docx or .pdf, optional)</label>
                    {idpForm.fileName ? (
                      <div className="flex items-center justify-between border border-slate-300 rounded-lg px-2.5 py-1.5 bg-white">
                        <span className="text-xs text-slate-600 truncate">{idpForm.fileName}</span>
                        <button onClick={removeIdpFile} className="text-xs font-semibold text-red-600 hover:text-red-700 shrink-0 ml-2">Remove</button>
                      </div>
                    ) : (
                      <input type="file" accept=".docx,.pdf" onChange={handleIdpFile}
                        className="block w-full text-xs text-slate-600 border border-slate-300 rounded-lg px-2.5 py-1.5 file:mr-2 file:py-1 file:px-2 file:rounded-md file:border-0 file:bg-slate-100 file:text-slate-700 file:text-xs" />
                    )}
                    <p className="text-xs text-slate-500 mt-1">Upload a Word file or a text-based PDF (not a scan or photo). Please don't attach the assessment rubric — only the coach's own notes are kept.</p>
                    {idpParsing && <p className="text-xs text-slate-500 mt-1 flex items-center gap-1.5"><Loader2 className="w-3 h-3 animate-spin" /> Reading document...</p>}
                    {idpError && <p className="text-xs text-red-600 mt-1">{idpError}</p>}
                  </div>
                  <div className="flex gap-2">
                    <button onClick={saveIdpFromObservation} className="bg-slate-900 text-white px-3 py-1.5 rounded-lg text-xs font-semibold">Save IDP</button>
                    <button onClick={closeIdpEditor} className="px-3 py-1.5 rounded-lg text-xs font-medium text-slate-500">Cancel</button>
                  </div>
                </div>
              )}
              <VoiceTextarea value={keyOutcomesFocus} onChange={e => setKeyOutcomesFocus(e.target.value)} rows={4}
                placeholder="Note the key outcomes from the coach's Individual Development Plan this session is focused on..."
                className="w-full border border-slate-300 rounded-lg px-3 py-2.5 text-sm" />
            </div>
          </div>
        )}

        {step === 1 && (
          <div className="space-y-4">
            <p className="text-sm text-slate-500">Capture the key planning details for this session.</p>

            {isCDiploma(formalCourseName) ? (
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-medium text-slate-500 mb-1.5 block">Session Topic <span className="text-red-500">*</span></label>
                  <select value={sessionTopic} onChange={e => setSessionTopic(e.target.value)}
                    className="w-full border border-slate-300 rounded-lg px-3 py-2.5 text-sm bg-white">
                    <option value="">Select...</option>
                    {orderedCDipTopics(matchedCompletedTask?.team).map(t => <option key={t} value={t}>{t}</option>)}
                  </select>
                  {!sessionTopic.trim() && (
                    <p className="text-xs text-red-500 mt-1">Required.</p>
                  )}
                </div>
                <div>
                  <label className="text-xs font-medium text-slate-500 mb-1.5 block">Coaching Activity</label>
                  <select value={coachingActivity} onChange={e => setCoachingActivity(e.target.value)}
                    className="w-full border border-slate-300 rounded-lg px-3 py-2.5 text-sm bg-white">
                    <option value="">Select...</option>
                    {COACHING_ACTIVITY_OPTIONS.map(n => <option key={n} value={n}>{n}</option>)}
                  </select>
                </div>
              </div>
            ) : (
              <div>
                <label className="text-xs font-medium text-slate-500 mb-1.5 block">{usesNewLabels(matchedCompletedTask || {}) ? "Session" : "Session Topic"} <span className="text-red-500">*</span></label>
                <select value={sessionTopicOption} onChange={e => handleSessionTopicOptionChange(e.target.value)}
                  className="w-full border border-slate-300 rounded-lg px-3 py-2.5 text-sm bg-white">
                  <option value="">
                    {selectedCoach?.topics?.length ? `Select a topic for ${selectedCoach.name}...` : "Select a topic..."}
                  </option>
                  {(selectedCoach?.topics || []).map(t => (
                    <option key={t} value={t}>{isTopicSuggestedByGap(t, selectedCoach?.idp?.performanceGap) ? `★ ${t}` : t}</option>
                  ))}
                  <option value="__other__">Other (type your own)</option>
                </select>
                {sessionTopicOption === "__other__" && (
                  <input value={sessionTopic} onChange={e => setSessionTopic(e.target.value)} placeholder="Custom session topic"
                    className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm mt-2" />
                )}
                {!sessionTopic.trim() && (
                  <p className="text-xs text-red-500 mt-1">Required.</p>
                )}
                {(!selectedCoach || !(selectedCoach.topics && selectedCoach.topics.length)) && (
                  <p className="text-xs text-slate-500 mt-1">No topics on file for this coach — add them via Coaches &amp; CETs (Add Coach or Bulk Upload → Topics column), or select Other.</p>
                )}
                {(() => {
                  const suggested = (selectedCoach?.topics || []).filter(t => isTopicSuggestedByGap(t, selectedCoach?.idp?.performanceGap));
                  return suggested.length > 0 ? (
                    <p className="text-xs text-amber-600 mt-1">★ Suggested from {selectedCoach.name}'s IDP Performance Gap: {suggested.join(", ")}</p>
                  ) : null;
                })()}
              </div>
            )}

            <div>
              <label className="text-xs font-medium text-slate-500 mb-1.5 block">
                Session Objective <span className="text-red-500">*</span>
              </label>
              <VoiceTextarea value={sessionPlan.sessionObjective} onChange={e => setSessionPlanField("sessionObjective", e.target.value)} rows={4}
                placeholder="What is the clear, measurable objective of this session?"
                className="w-full border border-slate-300 rounded-lg px-3 py-2.5 text-sm" />
              {!sessionPlan.sessionObjective.trim() && (
                <p className="text-xs text-red-500 mt-1">Required.</p>
              )}
            </div>

            {SESSION_PLAN_FIELDS.map(f => (
              <div key={f.key}>
                {f.key === "sizeOfPitch" ? (
                  <div>
                    <label className="text-xs font-medium text-slate-500 mb-1.5 block">
                      Size of Pitch {f.required && <span className="text-red-500">*</span>}
                    </label>
                    <div className="border border-slate-300 rounded-lg px-3 py-2 flex items-center gap-3 bg-white">
                      <div className="flex-1">
                        <p className="text-xs text-slate-500 mb-0.5">Length</p>
                        <input ref={pitchLengthRef} value={sessionPlan.pitchLength}
                          onChange={e => {
                            const clean = sanitizeAlphanumeric(e.target.value);
                            setSessionPlanField("pitchLength", clean);
                            if (clean.replace(/\D/g, "").length >= 2) pitchWidthRef.current && pitchWidthRef.current.focus();
                          }}
                          placeholder="e.g. 40m" className="w-full text-sm outline-none" />
                      </div>
                      <span className="text-slate-500 font-semibold">x</span>
                      <div className="flex-1">
                        <p className="text-xs text-slate-500 mb-0.5">Width</p>
                        <input ref={pitchWidthRef} value={sessionPlan.pitchWidth}
                          onChange={e => {
                            const clean = sanitizeAlphanumeric(e.target.value);
                            setSessionPlanField("pitchWidth", clean);
                            if (clean.replace(/\D/g, "").length >= 2) pitchLengthRef.current && pitchLengthRef.current.focus();
                          }}
                          placeholder="e.g. 30m" className="w-full text-sm outline-none" />
                      </div>
                    </div>
                    {f.required && (!sessionPlan.pitchLength.trim() || !sessionPlan.pitchWidth.trim()) && (
                      <p className="text-xs text-red-500 mt-1">Required.</p>
                    )}
                  </div>
                ) : f.key === "numberOfPlayers" ? (
                  <div>
                    <label className="text-xs font-medium text-slate-500 mb-1.5 block">
                      {f.label} {f.required && <span className="text-red-500">*</span>}
                    </label>
                    <input value={sessionPlan.numberOfPlayers} onChange={e => setSessionPlanField("numberOfPlayers", e.target.value)}
                      placeholder="e.g. 16 or 8v8" className="w-full border border-slate-300 rounded-lg px-3 py-2.5 text-sm" />
                    {f.required && !sessionPlan.numberOfPlayers.trim() && (
                      <p className="text-xs text-red-500 mt-1">Required.</p>
                    )}
                  </div>
                ) : (
                  <div>
                    <label className="text-xs font-medium text-slate-500 mb-1.5 block">
                      {f.label} {f.required && <span className="text-red-500">*</span>}
                    </label>
                    <VoiceTextarea value={sessionPlan[f.key]} onChange={e => setSessionPlanField(f.key, e.target.value)} rows={4}
                      placeholder={`Notes on ${f.label.toLowerCase()}...`} className="w-full border border-slate-300 rounded-lg px-3 py-2.5 text-sm" />
                    {f.required && !sessionPlan[f.key].trim() && (
                      <p className="text-xs text-red-500 mt-1">Required.</p>
                    )}
                  </div>
                )}
                {f.key === "sizeOfPitch" && (
                  <div className="mt-4">
                    <p className="text-sm font-semibold text-slate-800 mb-1.5">Type of Session <span className="text-red-500">*</span></p>
                    <div className="relative">
                      <button onClick={() => setTypeOfSessionOpen(o => !o)} type="button"
                        className="w-full border border-slate-300 rounded-lg px-3 py-2.5 text-sm bg-white flex items-center justify-between text-left">
                        <span className={sessionPlan.typeOfSession.length ? "text-slate-800" : "text-slate-500"}>
                          {sessionPlan.typeOfSession.length ? sessionPlan.typeOfSession.join(", ") : "Select type(s) of session..."}
                        </span>
                        <ChevronRight className={`w-4 h-4 text-slate-500 transition-transform ${typeOfSessionOpen ? "rotate-90" : ""}`} />
                      </button>
                      {typeOfSessionOpen && (
                        <div className="border border-slate-200 rounded-lg mt-1 p-2 bg-white shadow-sm">
                          {TYPE_OF_SESSION_OPTIONS.map(opt => (
                            <label key={opt} className="flex items-center gap-2 px-2 py-1.5 rounded-md hover:bg-slate-50 cursor-pointer">
                              <input type="checkbox" checked={sessionPlan.typeOfSession.includes(opt)} onChange={() => toggleTypeOfSession(opt)}
                                className="rounded border-slate-300" />
                              <span className="text-sm text-slate-700">{opt}</span>
                            </label>
                          ))}
                          <button onClick={() => setTypeOfSessionOpen(false)} type="button" className="text-xs font-semibold text-indigo-600 hover:text-indigo-700 mt-1 px-2">Done</button>
                        </div>
                      )}
                    </div>
                    {sessionPlan.typeOfSession.length === 0 && (
                      <p className="text-xs text-red-500 mt-1">Required — select at least one type of session.</p>
                    )}

                    {sessionPlan.typeOfSession.includes("Progressive (PP/PG/GT/TG)") && (
                      <div className="mt-3 pl-3 border-l-2 border-slate-200">
                        <p className="text-xs font-medium text-slate-500 mb-1.5">Progressive type</p>
                        <div className="flex gap-2 flex-wrap">
                          {PROGRESSIVE_SUBOPTIONS.map(opt => (
                            <button key={opt} onClick={() => toggleProgressiveType(opt)} type="button"
                              className={`flex items-center gap-2 text-sm px-3 py-1.5 rounded-lg border transition-colors ${
                                sessionPlan.progressiveType.includes(opt) ? "border-slate-900 bg-slate-50" : "border-slate-200 bg-white"
                              }`}>
                              <span className={`w-4 h-4 rounded flex items-center justify-center shrink-0 border-2 ${
                                sessionPlan.progressiveType.includes(opt) ? "bg-slate-900 border-slate-900" : "border-slate-300 bg-white"
                              }`}>
                                {sessionPlan.progressiveType.includes(opt) && <Check className="w-3 h-3 text-white" />}
                              </span>
                              {opt}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    {sessionPlan.typeOfSession.includes("Play / Practice / Play (PPP)") && (
                      <div className="mt-3 pl-3 border-l-2 border-slate-200">
                        <p className="text-xs font-medium text-slate-500 mb-1.5">PPP type</p>
                        <div className="flex gap-2 flex-wrap">
                          {PPP_SUBOPTIONS.map(opt => (
                            <button key={opt} onClick={() => togglePppType(opt)} type="button"
                              className={`flex items-center gap-2 text-sm px-3 py-1.5 rounded-lg border transition-colors ${
                                sessionPlan.pppType.includes(opt) ? "border-slate-900 bg-slate-50" : "border-slate-200 bg-white"
                              }`}>
                              <span className={`w-4 h-4 rounded flex items-center justify-center shrink-0 border-2 ${
                                sessionPlan.pppType.includes(opt) ? "bg-slate-900 border-slate-900" : "border-slate-300 bg-white"
                              }`}>
                                {sessionPlan.pppType.includes(opt) && <Check className="w-3 h-3 text-white" />}
                              </span>
                              {opt}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            ))}

            {!(sessionType === "formal" && (isCDiploma(formalCourseName) || ["FoF", "FoGK", "FoFu"].includes(courseLevelFor(formalCourseName)))) && (
            <div>
              <p className="text-sm font-semibold text-slate-800 mb-1.5">Pitch Geography</p>
              <p className="text-xs text-slate-500 mb-2">Tap D3 / M3 / F3 to select all six zones in that third at once, or tap individual zones on the pitch below.</p>
              <div className="flex gap-2 flex-wrap mb-3">
                {["D3", "M3", "F3"].map(opt => (
                  <button key={opt} type="button" onClick={() => toggleThird(opt)}
                    className={`text-sm font-medium px-3 py-1.5 rounded-full border transition-colors ${
                      sessionPlan.pitchGeography.includes(opt) ? "bg-slate-900 text-white border-slate-900" : "bg-white text-slate-500 border-slate-200 hover:border-slate-300"
                    }`}>
                    {opt}
                  </button>
                ))}
              </div>

              <div className="flex items-center justify-between mb-1.5">
                <p className="text-xs font-medium text-slate-500">Tap a zone on the pitch to mark it as used</p>
                <button onClick={selectFullPitch} type="button"
                  className={`text-xs font-semibold px-3 py-1.5 rounded-lg border transition-colors ${
                    sessionPlan.zonesUsed.length === 18 ? "bg-emerald-600 text-white border-emerald-600" : "text-emerald-700 border-emerald-300 hover:bg-emerald-50"
                  }`}>
                  {sessionPlan.zonesUsed.length === 18 ? "Clear Full Pitch" : "Full Pitch"}
                </button>
              </div>
              <div className="bg-slate-900 rounded-lg p-3">
                <PitchZoneDiagram selectedZones={sessionPlan.zonesUsed} onToggleZone={toggleZoneUsed} />
              </div>
              {sessionPlan.zonesUsed.length > 0 && (
                <p className="text-xs text-slate-500 mt-1.5">Selected zones: {sessionPlan.zonesUsed.join(", ")}</p>
              )}
            </div>
            )}
          </div>
        )}

        {step === 2 && (
          <div className="space-y-5">
            {lockEarly && (
              <div className="rounded-lg border border-indigo-200 bg-indigo-50 p-4 space-y-3">
                <div>
                  <p className="text-sm font-semibold text-indigo-800">Joint session with {sharedPartnerName}</p>
                  <p className="text-xs text-indigo-700 mt-0.5">
                    Scoring {selectedCoach?.name || "this coach"} only. The session details and plan come from {sharedPartnerName}'s report
                    {sessionPlan.sessionObjective ? <> (objective: <em>{sessionPlan.sessionObjective}</em>)</> : null}.
                    If this coach's pitch was a different size, revise it here.
                  </p>
                </div>
                <div className="border border-indigo-200 rounded-lg px-3 py-2 flex items-center gap-3 bg-white">
                  <div className="flex-1">
                    <p className="text-xs text-slate-500 mb-0.5">Pitch length</p>
                    <input value={sessionPlan.pitchLength} onChange={e => setSessionPlanField("pitchLength", e.target.value)} placeholder="e.g. 40m" className="w-full text-sm outline-none" />
                  </div>
                  <span className="text-slate-500 font-semibold">x</span>
                  <div className="flex-1">
                    <p className="text-xs text-slate-500 mb-0.5">Pitch width</p>
                    <input value={sessionPlan.pitchWidth} onChange={e => setSessionPlanField("pitchWidth", e.target.value)} placeholder="e.g. 30m" className="w-full text-sm outline-none" />
                  </div>
                </div>
              </div>
            )}
            {!(isBDiploma(formalCourseName) || isADiploma(formalCourseName)) && (
            <div className="rounded-lg border border-indigo-200 bg-indigo-50 p-4">
              <p className="text-sm font-semibold text-indigo-800 mb-1">SOCHANGEIT Evidence Checklist{dual ? ` — ${activeName}` : ""}</p>
              <p className="text-xs text-indigo-600 mb-3">Tick any elements observed as evidence of turning around a faltering session. These do not count toward the assessment score.</p>
              <div className="grid sm:grid-cols-2 gap-2">
                {SOCHANGEIT_ITEMS.map(item => (
                  <button key={item.key} onClick={() => toggleSochangeit(item.key)}
                    className={`flex items-center gap-2 text-left px-3 py-2 rounded-lg border transition-colors ${
                      sochangeit[item.key] ? "border-indigo-300 bg-white" : "border-indigo-100 bg-white/50"
                    }`}>
                    <span className={`w-4 h-4 rounded flex items-center justify-center shrink-0 border-2 ${
                      sochangeit[item.key] ? "bg-indigo-600 border-indigo-600" : "border-indigo-300 bg-white"
                    }`}>
                      {sochangeit[item.key] && <Check className="w-3 h-3 text-white" />}
                    </span>
                    <span className="text-sm text-slate-700">{item.label}</span>
                  </button>
                ))}
              </div>
            </div>
            )}

            {dual && activeSlot === "B" && (
              <div className="rounded-lg border border-indigo-200 bg-indigo-50 p-4 space-y-3">
                <p className="text-xs text-indigo-700">
                  Joint session with {nameA}. If {nameB}'s pitch was a different size, revise it here — leave blank if it was the same
                  ({sessionPlan.pitchLength || "?"} x {sessionPlan.pitchWidth || "?"}).
                </p>
                <div className="border border-indigo-200 rounded-lg px-3 py-2 flex items-center gap-3 bg-white">
                  <div className="flex-1">
                    <p className="text-xs text-slate-500 mb-0.5">Pitch length</p>
                    <input ref={pitchOverLRef} value={pitchOverL}
                      onChange={e => {
                        const clean = sanitizeAlphanumeric(e.target.value);
                        setPitchOverL(clean);
                        if (clean.replace(/\D/g, "").length >= 2) pitchOverWRef.current && pitchOverWRef.current.focus();
                      }}
                      placeholder={sessionPlan.pitchLength || "e.g. 40m"} className="w-full text-sm outline-none" />
                  </div>
                  <span className="text-slate-500 font-semibold">x</span>
                  <div className="flex-1">
                    <p className="text-xs text-slate-500 mb-0.5">Pitch width</p>
                    <input ref={pitchOverWRef} value={pitchOverW}
                      onChange={e => {
                        const clean = sanitizeAlphanumeric(e.target.value);
                        setPitchOverW(clean);
                        if (clean.replace(/\D/g, "").length >= 2) pitchOverLRef.current && pitchOverLRef.current.focus();
                      }}
                      placeholder={sessionPlan.pitchWidth || "e.g. 30m"} className="w-full text-sm outline-none" />
                  </div>
                </div>
              </div>
            )}

            <div className="sticky top-0 bg-white pb-2 z-10">
              {dual && <div className="mb-2">{coachSwitch}</div>}
              <div className="flex items-center justify-between mb-1.5">
                <p className="text-sm font-semibold text-slate-800 flex items-center gap-1.5"><ListChecks className="w-4 h-4" /> Assessment Scoring{dual ? ` — ${activeName}` : ""}</p>
                <p className="text-sm font-bold text-slate-900">{runningTotal} / {MAX_TOTAL_SCORE}</p>
              </div>
              <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden">
                <div className="h-full bg-slate-900 transition-all" style={{ width: `${Math.min(100, (runningTotal / MAX_TOTAL_SCORE) * 100)}%` }} />
              </div>
              <p className="text-xs text-slate-500 mt-2">Score each of the 6 areas 0–3. Maximum possible is {MAX_TOTAL_SCORE} points.</p>
            </div>

            {ASSESSMENT_AREAS.map(a => {
              const currentScore = areas[a.key].score;
              return (
                <div key={a.key} className="rounded-lg border border-slate-200 bg-white p-4">
                  <p className="text-sm font-semibold text-slate-800">{a.label}</p>
                  <p className="text-xs text-slate-500 mb-2">{a.desc}</p>
                  <div className="flex gap-2 mb-3 flex-wrap">
                    {SCORE_LEVELS.map(l => (
                      <button key={l.value} onClick={() => setArea(a.key, "score", l.value)}
                        className={`text-xs font-medium px-3 py-1.5 rounded-full border transition-colors ${
                          currentScore === l.value ? l.color : "bg-white text-slate-500 border-slate-200"
                        }`}>
                        {l.value} · {l.label}
                      </button>
                    ))}
                  </div>
                  {typeof currentScore === "number" && (
                    <div className="bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 mb-2">
                      <p className="text-xs text-slate-500">{a.descriptors[currentScore]}</p>
                    </div>
                  )}
                  <VoiceTextarea value={areas[a.key].notes} onChange={ev => setArea(a.key, "notes", ev.target.value)}
                    placeholder={`Evidence for ${a.label.toLowerCase()} observed in this session...`}
                    className={`w-full border rounded-lg px-3 py-2 text-sm bg-white ${
                      typeof currentScore === "number" && currentScore <= 1 && !areas[a.key].notes.trim() ? "border-red-300" : "border-slate-200"
                    }`} rows={4} />
                  {typeof currentScore === "number" && currentScore <= 1 && !areas[a.key].notes.trim() && (
                    <p className="text-xs text-red-500 mt-1">Required — please add evidence/comments for this score before continuing.</p>
                  )}
                </div>
              );
            })}

            <div className="h-28" />
          </div>
        )}

        {step === 3 && (
          <div className="space-y-4">
            {coachSwitch}
            <div>
              <label className="text-xs font-medium text-slate-500 mb-1.5 block">Key strengths observed{dual ? ` — ${activeName}` : ""}</label>
              <VoiceTextarea value={strengths} onChange={e => setStrengths(e.target.value)} rows={4}
                placeholder="What did the coach do well in this session?" className="w-full border border-slate-300 rounded-lg px-3 py-2.5 text-sm" />
            </div>
            <div>
              <label className="text-xs font-medium text-slate-500 mb-1.5 block">Areas for development</label>
              <VoiceTextarea value={areasForDevelopment} onChange={e => setAreasForDevelopment(e.target.value)} rows={4}
                placeholder="What should the coach focus on improving?" className="w-full border border-slate-300 rounded-lg px-3 py-2.5 text-sm" />
            </div>
            <div>
              <label className="text-xs font-medium text-slate-500 mb-1.5 block">Additional plan notes for the coach <span className="text-red-500">*</span></label>
              <VoiceTextarea value={planNotes} onChange={e => setPlanNotes(e.target.value)} rows={4}
                placeholder="Add any specific actions, timelines, or goals for this coach's development..." className="w-full border border-slate-300 rounded-lg px-3 py-2.5 text-sm" />
              {!planNotes.trim() && (
                <p className="text-xs text-red-500 mt-1">Required — please add at least a brief note before saving.</p>
              )}
            </div>
          </div>
        )}

        {step === 4 && (
          <div className="space-y-5">
            {coachSwitch}
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="text-xs font-medium text-slate-500 block">{dual ? `${activeName}'s Action Plan` : "Coach's Action Plan"}</label>
                <button onClick={suggestActions} className="text-xs font-semibold text-indigo-600 hover:text-indigo-700">Suggest Actions</button>
              </div>
              <p className="text-xs text-slate-500 mb-2">Auto-suggested from the assessment scoring, areas for development, and plan notes — edit freely.</p>
              <div className="space-y-2">
                {[0, 1, 2].map(idx => (
                  <div key={idx} className="flex items-start gap-2">
                    <span className="text-sm font-semibold text-slate-500 w-5 pt-2">{idx + 1}.</span>
                    <textarea
                      ref={el => actionTextareaRefs.current[idx] = el}
                      value={actionPlan[idx]} onChange={e => setActionItem(idx, e.target.value)} rows={1}
                      placeholder={`Action ${idx + 1}`} className="flex-1 border border-slate-300 rounded-lg px-3 py-2 text-sm resize-none overflow-hidden" />
                  </div>
                ))}
              </div>
            </div>

            <div className="grid sm:grid-cols-2 gap-3">
              {(sessionType === "formal" && threshold !== null) && (
                <div className={`rounded-lg border p-3 ${runningTotal >= threshold ? "border-emerald-200 bg-emerald-50" : "border-red-200 bg-red-50"}`}>
                  <p className="text-xs text-slate-500">Score vs. {formalCourseName} threshold</p>
                  <p className={`text-sm font-bold ${runningTotal >= threshold ? "text-emerald-700" : "text-red-700"}`}>
                    {runningTotal}/{MAX_TOTAL_SCORE} (min. {threshold} required)
                  </p>
                </div>
              )}
              <div>
                <label className="text-xs font-medium text-slate-500 mb-1.5 block">
                  {sessionType === "informal" ? "Assessment Outcome (Indicative)" : "Assessment Outcome"}
                </label>
                <select value={assessmentOutcome} onChange={e => { setAssessmentOutcome(e.target.value); setOutcomeManuallySet(true); }}
                  className="w-full border border-slate-300 rounded-lg px-3 py-2.5 text-sm bg-white">
                  <option value="">Not set</option>
                  <option value="Highly Competent">Highly Competent</option>
                  <option value="Competent">Competent</option>
                  <option value="Not Yet Competent">Not Yet Competent</option>
                  <option value="N/A">N/A</option>
                </select>
                {outcomeManuallySet ? (
                  <p className="text-xs text-amber-600 mt-1">
                    Manually set — score-based suggestion is {suggestedOutcome}.{" "}
                    <button type="button" onClick={() => setOutcomeManuallySet(false)} className="underline font-medium">Sync with score</button>
                  </p>
                ) : (
                  <p className="text-xs text-slate-500 mt-1">Automatically follows the assessment score: {suggestedOutcome}</p>
                )}
                {sessionType === "informal" && (
                  <p className="text-xs text-slate-500 mt-1">
                    Indicative only — calculated using the same scoring system as formal courses (6 assessment areas, scored 0–3 each, {MAX_TOTAL_SCORE} points max). This is not a formal qualification outcome.
                  </p>
                )}
              </div>
            </div>

            {isHighlyCompetent && (
              <div className="rounded-lg border border-violet-200 bg-violet-50 p-4">
                <p className="text-sm font-semibold text-violet-800 mb-1">Potential Future Pathways</p>
                <p className="text-xs text-violet-600 mb-3">
                  This coach is tracking as Highly Competent ({runningTotal}/{MAX_TOTAL_SCORE}). Flag any pathways worth exploring with them — only shown for Highly Competent outcomes.
                </p>
                <div className="flex gap-2 flex-wrap">
                  {POTENTIAL_PATHWAY_OPTIONS.map(opt => (
                    <button key={opt} onClick={() => togglePathway(opt)}
                      className={`flex items-center gap-2 text-sm px-3 py-1.5 rounded-lg border transition-colors ${
                        potentialPathways.includes(opt) ? "border-violet-600 bg-violet-100 text-violet-800" : "border-violet-200 bg-white text-violet-500"
                      }`}>
                      <span className={`w-4 h-4 rounded flex items-center justify-center shrink-0 border-2 ${
                        potentialPathways.includes(opt) ? "bg-violet-600 border-violet-600" : "border-violet-300 bg-white"
                      }`}>
                        {potentialPathways.includes(opt) && <Check className="w-3 h-3 text-white" />}
                      </span>
                      {opt}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div>
              <label className="text-xs font-medium text-slate-500 mb-1.5 block flex items-center gap-1.5"><PenLine className="w-3.5 h-3.5" /> Assessor Signature</label>
              <input value={assessorSignature} onChange={e => setAssessorSignature(e.target.value)}
                placeholder="Type your name to sign off this report" style={{ fontFamily: "cursive" }}
                className="w-full border border-slate-300 rounded-lg px-3 py-2.5 text-base" />
              {isCetRole && <p className="text-xs text-slate-500 mt-1">Auto-filled from the selected CET — edit if needed.</p>}
              {isTdRole && (
                <p className="text-xs text-slate-500 mt-1">Auto-filled from the Technical Director's name entered in Session Details — edit if needed.</p>
              )}
            </div>

            {dual && (
              <p className="text-xs text-slate-500 rounded-lg bg-slate-50 border border-slate-200 px-3 py-2">
                Submit {nameA} or {nameB} on their own, or both together. A coach who isn't submitted is kept as a draft in Drafts so you can finish them later.
                The assessor signature is shared by both.
              </p>
            )}
          </div>
        )}
      </div>

      <div className="flex justify-between items-center">
        <button onClick={() => setStep(s => Math.max(lockEarly ? 2 : 0, s - 1))} disabled={step === (lockEarly ? 2 : 0)}
          className="flex items-center gap-1.5 px-4 py-2.5 rounded-lg text-sm font-medium text-slate-500 disabled:opacity-0">
          <ChevronLeft className="w-4 h-4" /> Back
        </button>
        <div className="flex items-center gap-2 flex-wrap justify-end">
          <button onClick={handleSaveAndReturn} disabled={!canSaveDraft()} title={!canSaveDraft() ? "Select or add a coach first to save a draft" : undefined}
            className="flex items-center gap-1.5 bg-white border border-slate-300 text-slate-700 px-4 py-2.5 rounded-lg text-sm font-semibold hover:bg-slate-50 disabled:bg-slate-100 disabled:text-slate-500">
            <Clock className="w-4 h-4" /> Save & Return
          </button>
          {step < 4 ? (
            <button onClick={handleNext}
              disabled={(step === 0 && !canProceedStep0()) || (step === 1 && !canProceedSessionPlan()) || (step === 2 && !stepIsComplete(2)) || (step === 3 && !stepIsComplete(3))}
              className="flex items-center gap-1.5 bg-slate-900 text-white px-5 py-2.5 rounded-lg text-sm font-semibold disabled:bg-slate-300">
              Next <ArrowRight className="w-4 h-4" />
            </button>
          ) : dual ? (
            <>
              {[["A", nameA], ["B", nameB]].map(([slot, nm]) => (
                <button key={slot} onClick={() => requestSubmitDual(slot)} disabled={!slotReady(slot)}
                  title={!slotReady(slot) ? `Finish ${nm}'s scoring and plan notes first` : `Submit ${nm} now and keep the other coach as a draft`}
                  className="flex items-center gap-1.5 bg-emerald-600 text-white px-4 py-2.5 rounded-lg text-sm font-semibold hover:bg-emerald-700 disabled:bg-slate-300 disabled:hover:bg-slate-300 max-w-[11rem]">
                  <Check className="w-4 h-4 shrink-0" /> <span className="truncate">Submit {nm}</span>
                </button>
              ))}
              <button onClick={() => requestSubmitDual("both")} disabled={!(slotReady("A") && slotReady("B"))}
                title={!(slotReady("A") && slotReady("B")) ? "Both coaches need their scoring and plan notes finished" : "Submit both coaches"}
                className="flex items-center gap-1.5 bg-slate-900 text-white px-4 py-2.5 rounded-lg text-sm font-semibold hover:bg-slate-800 disabled:bg-slate-300 disabled:hover:bg-slate-300">
                <Check className="w-4 h-4" /> Submit both
              </button>
            </>
          ) : (
            <button onClick={handleSaveAndSubmit} disabled={!canSave()}
              title={!canSave() ? "Add a note under 'Additional plan notes for the coach' on the Feedback step first" : undefined}
              className="flex items-center gap-1.5 bg-emerald-600 text-white px-5 py-2.5 rounded-lg text-sm font-semibold hover:bg-emerald-700 disabled:bg-slate-300 disabled:hover:bg-slate-300">
              <Check className="w-4 h-4" /> Save & Submit
            </button>
          )}
        </div>
      </div>

      {dupPrompt && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4" role="dialog" aria-modal="true">
          <div className="bg-white rounded-xl shadow-xl max-w-md w-full p-5">
            <h3 className="text-base font-bold text-slate-900">Both coaches have identical notes</h3>
            <p className="text-sm text-slate-600 mt-2">
              {nameA} and {nameB} have exactly the same text in: <strong>{identicalNoteFields().join(", ")}</strong>.
              Each coach should get feedback on their own session. Is that intended?
            </p>
            <div className="flex flex-wrap justify-end gap-2 mt-4">
              <button onClick={() => setDupPrompt(null)}
                className="px-4 py-2 rounded-lg text-sm font-semibold bg-slate-900 text-white hover:bg-slate-800">Go back and edit</button>
              <button onClick={() => { const w = dupPrompt; setDupPrompt(null); submitDual(w); }}
                className="px-4 py-2 rounded-lg text-sm font-semibold bg-white border border-slate-300 text-slate-700 hover:bg-slate-50">Submit anyway</button>
            </div>
          </div>
        </div>
      )}

      {step === 2 && (
        <div className="fixed right-4 z-40 bg-white border-2 border-slate-300 rounded-xl shadow-lg px-3 py-2.5 flex flex-col items-center gap-1.5 w-24"
          style={{ top: `calc(8rem + ${keyboard.offsetTop}px)` }}>
          <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">Timer</p>
          <p className="text-xl font-bold text-slate-900 tabular-nums">{swFormat(swSeconds)}</p>
          <div className="flex items-center gap-1">
            <button onClick={swToggle}
              className={`text-[11px] font-semibold px-2 py-1 rounded-md ${swRunning ? "bg-red-100 text-red-700 hover:bg-red-200" : "bg-emerald-100 text-emerald-700 hover:bg-emerald-200"}`}>
              {swRunning ? "Stop" : "Start"}
            </button>
            <button onClick={swReset} title="Reset"
              className="text-[11px] font-semibold px-2 py-1 rounded-md bg-slate-100 text-slate-500 hover:bg-slate-200">
              Reset
            </button>
          </div>
        </div>
      )}
      {step === 2 && !notesVisibleFull && !(keyboardUp && !notesFocused) && (
        <button type="button" onClick={() => { setNotesOpen(true); setTimeout(() => { const el = notesBoxRef.current; el && el.focus(); }, 50); }}
          className="fixed right-3 z-30 flex items-center gap-1.5 bg-white border border-slate-300 shadow-md rounded-full px-3 py-1.5 text-xs font-semibold text-slate-700"
          style={{ bottom: `calc(${keyboard.insetBottom}px + 0.75rem)` }}>
          General Notes{cetNotes && cetNotes.trim() ? <span className="w-2 h-2 rounded-full bg-emerald-500" title="Has notes" /> : null}
        </button>
      )}
      {step === 2 && notesVisibleFull && (
        <div className="fixed left-0 right-0 z-30 bg-white border-t border-slate-300 shadow-[0_-4px_16px_rgba(0,0,0,0.08)]"
          style={{ bottom: keyboard.insetBottom }}
          onFocus={() => setNotesFocused(true)} onBlur={() => setNotesFocused(false)}>
          <div className="max-w-5xl mx-auto px-4 py-3">
            <div className="flex items-center justify-between gap-2 mb-1">
              <p className="text-sm font-semibold text-slate-800">General Notes{dual ? ` — ${activeName}` : ""}</p>
              <button type="button" onClick={() => { setNotesOpen(false); setNotesFocused(false); }}
                className="text-xs font-semibold text-slate-500 border border-slate-200 rounded-md px-2 py-0.5 hover:bg-slate-50">Hide</button>
            </div>
            <p className="text-xs text-slate-500 mb-2 hidden sm:block">Always visible while scoring — use this for anything that doesn't fit neatly under one assessment area.</p>
            <VoiceTextarea ref={notesBoxRef} value={cetNotes} onChange={e => setCetNotes(e.target.value)} rows={3}
              placeholder="Add any general notes here..." className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm" />
          </div>
        </div>
      )}
    </div>
  );
}

// Standalone single-observation HTML report, used by the "Download PDF"
// button on ReportView. Styled to mirror the on-screen report (same score
// colours, card layout, badges) and sized for A4 printing/PDF export via
// window.print(), rather than the plain data-dump table this started as.
function buildObservationInnerHtml(obs) {
  const esc = (s) => (s || "").toString().replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const total = totalForObs(obs);
  const actionItems = (obs.actionPlan || []).filter(a => a && a.trim());
  const pitchMap = obs.sessionPlan?.zonesUsed?.length > 0
    ? `<div class="section" data-pdf-nosplit="1"><p class="section-title">Pitch Zones Used</p>${buildPitchZoneSvg(obs.sessionPlan.zonesUsed)}</div>`
    : "";
  const showPathways = obs.assessmentOutcome === "Highly Competent" && obs.potentialPathways && obs.potentialPathways.length > 0;
  const outcomeClass = obs.assessmentOutcome === "Highly Competent" ? "outcome-highly"
    : obs.assessmentOutcome === "Competent" ? "outcome-competent"
    : obs.assessmentOutcome === "Not Yet Competent" ? "outcome-notyet" : "outcome-neutral";
  const thresholdPass = obs.diplomaThreshold != null && total >= obs.diplomaThreshold;
  const logoUrl = memberFederationLogo(obs.memberFederation);

  const sessionPlanFieldCards = obs.sessionPlan ? SESSION_PLAN_FIELDS.filter(f => {
    if (f.key === "sizeOfPitch") return !!(obs.sessionPlan.pitchLength || obs.sessionPlan.pitchWidth);
    return (obs.sessionPlan[f.key] || "").toString().trim().length > 0;
  }).map(f => {
    const value = f.key === "sizeOfPitch"
      ? (obs.sessionPlan.pitchLength || obs.sessionPlan.pitchWidth ? `${esc(obs.sessionPlan.pitchLength) || "—"} x ${esc(obs.sessionPlan.pitchWidth) || "—"}` : "—")
      : esc(obs.sessionPlan[f.key]) || "—";
    return `<div class="plan-field-card"><p class="plan-field-label">${esc(f.label)}</p><p class="plan-field-value">${value}</p></div>`;
  }).join("") : "";
  const typeOfSessionCard = obs.sessionPlan?.typeOfSession?.length > 0
    ? `<div class="plan-field-card" style="grid-column: span 2;">
        <p class="plan-field-label">Type of Session</p>
        <div>${obs.sessionPlan.typeOfSession.map(t => `<span class="chip-slate">${esc(t)}</span>`).join("")}</div>
        ${obs.sessionPlan.progressiveType?.length > 0 ? `<p class="plan-field-sub">Progressive type: ${esc(obs.sessionPlan.progressiveType.join(", "))}</p>` : ""}
        ${obs.sessionPlan.pppType?.length > 0 ? `<p class="plan-field-sub">PPP type: ${esc(obs.sessionPlan.pppType.join(", "))}</p>` : ""}
      </div>`
    : "";
  const sessionObjectiveCard = obs.sessionPlan?.sessionObjective
    ? `<div class="info-box"><p class="info-box-label">Session Objective</p>${esc(obs.sessionPlan.sessionObjective)}</div>`
    : "";
  const sessionPlanSection = (sessionObjectiveCard || sessionPlanFieldCards || typeOfSessionCard || pitchMap)
    ? `<div class="section">
        <p class="section-title">Session Plan</p>
        ${sessionObjectiveCard}
        <div class="plan-fields-grid">${sessionPlanFieldCards}${typeOfSessionCard}</div>
        ${pitchMap}
      </div>`
    : "";

  const areaCards = obs.areas ? ASSESSMENT_AREAS.map(a => {
    const d = obs.areas[a.key] || {};
    const lvl = SCORE_LEVELS.find(l => l.value === d.score);
    const badgeClass = typeof d.score === "number" ? `badge-${d.score}` : "badge-none";
    return `
      <div class="area-card" data-pdf-nosplit="1">
        <div class="area-head">
          <span class="area-name">${esc(a.label)}</span>
          ${lvl ? `<span class="badge ${badgeClass}">${lvl.value} · ${esc(lvl.label)}</span>` : `<span class="badge badge-none">—</span>`}
        </div>
        <p class="area-desc">${esc(a.desc)}</p>
        ${typeof d.score === "number" ? `<p class="area-descriptor">${esc(a.descriptors[d.score])}</p>` : ""}
        <p class="area-notes">${esc(d.notes) || "No evidence recorded."}</p>
      </div>`;
  }).join("") : "";

  return `
        <div class="meta-grid">
          <div><p class="meta-label">Coach</p><p class="meta-value">${esc(obs.coachName) || "—"}${obs.sharedSessionId && obs.sharedWithName ? `<br/><span style="font-weight:600;color:#4338ca;font-size:11px;">Joint session with ${esc(obs.sharedWithName)}</span>` : ""}</p></div>
          <div><p class="meta-label">${esc(obs.educatorRole) || "Coach Education Tutor (CET)"}</p><p class="meta-value">${esc(obs.coachEducatorName) || "—"}</p></div>
          <div><p class="meta-label">Date</p><p class="meta-value">${obs.date ? new Date(obs.date).toLocaleDateString("en-GB") : "—"}</p></div>
        </div>
        ${obs.ageGroup ? `<p style="font-size:12.5px;color:#64748b;margin-top:-8px;">Context: ${esc(obs.ageGroup)}</p>` : ""}
        ${obs.sessionTopic ? `<p style="font-size:12.5px;color:#64748b;">Session Topic: <strong>${esc(obs.sessionTopic)}</strong></p>` : ""}

        ${obs.keyOutcomesFocus ? `<div class="info-box"><p class="info-box-label">Key Outcomes Focus (from IDP)</p>${esc(obs.keyOutcomesFocus).replace(/\n/g, "<br/>")}</div>` : ""}

        ${sessionPlanSection}

        ${areaCards ? `
        <div class="section">
          <p class="section-title"><span>Assessment Scoring</span><span class="score-total">${total ?? "—"} / ${MAX_TOTAL_SCORE}</span></p>
          <div class="areas-grid">${areaCards}</div>
        </div>` : ""}

        <div class="two-col" data-pdf-nosplit="1">
          <div class="box box-green">
            <p class="box-title">Strengths</p>
            <p style="margin:0;">${esc(obs.strengths) || "—"}</p>
          </div>
          <div class="box box-amber">
            <p class="box-title">Areas for Development</p>
            <p style="margin:0;">${esc(obs.areas_feedback) || "—"}</p>
          </div>
        </div>

        ${(obs.diplomaThreshold != null || obs.assessmentOutcome) ? `
        <div class="final-score-row" data-pdf-nosplit="1">
          ${obs.diplomaThreshold != null ? `
          <div class="final-score-box ${thresholdPass ? "final-score-pass" : "final-score-fail"}">
            <p class="final-score-label">Final Score vs. ${esc(obs.formalCourseName)} threshold</p>
            <p class="final-score-value ${thresholdPass ? "pass" : "fail"}">${total}/${MAX_TOTAL_SCORE} <span style="font-size:11px;font-weight:400;color:#64748b;">(min. ${obs.diplomaThreshold} required)</span></p>
          </div>` : "<div></div>"}
          ${obs.assessmentOutcome ? `
          <div class="outcome-box">
            <p style="font-size:11px;color:#64748b;margin:0;">${obs.sessionType === "informal" ? "Assessment Outcome (Indicative)" : "Assessment Outcome"}</p>
            <span class="outcome-badge ${outcomeClass}">${esc(obs.assessmentOutcome)}</span>
          </div>` : ""}
        </div>` : ""}

        ${showPathways ? `
        <div class="pathway-box" data-pdf-nosplit="1">
          <p class="pathway-title">Potential Future Pathways</p>
          ${obs.potentialPathways.map(p => `<span class="pathway-chip">${esc(p)}</span>`).join("")}
        </div>` : ""}

        <div data-pdf-nosplit="1">
        <div class="section">
          <p class="section-title">Development Plan</p>
          ${obs.planNotes ? `<div class="box box-slate" style="margin-bottom:10px;"><p class="box-title" style="font-size:12px;">Coach Educator's Notes</p><p style="margin:0;">${esc(obs.planNotes)}</p></div>` : ""}
          ${actionItems.length > 0 ? `
          <div class="action-plan-box">
            <p class="box-title" style="font-size:12px;">Coach's Action Plan</p>
            <ol class="action-plan">${actionItems.map(a => `<li>${esc(a)}</li>`).join("")}</ol>
          </div>` : ""}
          ${!obs.planNotes && actionItems.length === 0 ? `<p style="font-size:12.5px;color:#64748b;">No specific plan items recorded.</p>` : ""}
        </div>

        <div class="signature-row">
          <div>
            <p class="signature-label">${esc(obs.educatorRole) || "Coach Education Tutor (CET)"} Name</p>
            <p class="signature-name">${esc(obs.coachEducatorName) || "—"}</p>
          </div>
          <div>
            <p class="signature-label">Assessor Signature</p>
            <p class="signature-script">${esc(obs.assessorSignature) || "—"}</p>
          </div>
        </div>
        </div>
  `;
}

function buildSingleObservationHtml(obs) {
  const esc = (s) => (s || "").toString().replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const logoUrl = memberFederationLogo(obs.memberFederation);
  return `<html>
    <head>
      <title>${esc(obs.coachName)} - Coaching Observation Report</title>
      ${REPORT_STYLE_TAG}
    </head>
    <body>
      <div class="page">
        <div class="header">
          <div class="header-icon"><img src="${logoUrl}" alt="${esc((MEMBER_FEDERATIONS.find(m => m.key === obs.memberFederation) || {}).label || "Football Victoria")} logo" /></div>
          <div>
            <h1>Coaching Observation Report</h1>
            <p class="subtitle">${esc(obs.coachName) || "—"}</p>
          </div>
          <span class="type-badge">${obs.sessionType === "formal" ? `Formal · ${esc(obs.formalCourseName)}${obs.courseNumber ? ` (#${esc(obs.courseNumber)})` : ""}${obs.diplomaBlock ? " · " + esc(obs.diplomaBlock) : ""}` : "Informal Club Session"}</span>
          ${obs.memberFederation !== "FA" ? `<div class="header-icon"><img src="${(MEMBER_FEDERATIONS.find(m => m.key === "FA") || {}).logoUrl || ""}" alt="Football Australia logo" /></div>` : ""}
        </div>

${buildObservationInnerHtml(obs)}

        <div class="footer-note">
          CODA was created by Craig Moore. For additional information, suggested changes or any query contact craigianmoore@gmail.com
        </div>
      </div>
      <script>window.onload = function(){ window.print(); };</script>
    </body>
  </html>`;
}

function ReportView({ observations, reportId, coaches, onBack, onEditDraft, onSubmitDraft }) {
  const [showReopenAuth, setShowReopenAuth] = useState(false);
  const [reopenName, setReopenName] = useState("");
  const [reopenPin, setReopenPin] = useState("");
  const [reopenError, setReopenError] = useState("");
  const [reopening, setReopening] = useState(false);
  const obs = observations.find(o => o.id === reportId);
  if (!obs) return <div className="text-slate-500 text-sm">Report not found.</div>;
  const total = totalForObs(obs);
  const areasForDevelopmentText = obs.areas_feedback ?? obs.areas_text ?? "";
  const outcomeColor = obs.assessmentOutcome === "Competent" ? "bg-emerald-100 text-emerald-700"
    : obs.assessmentOutcome === "Not Yet Competent" ? "bg-red-100 text-red-700"
    : "bg-slate-100 text-slate-500";
  const coach = coaches?.find(c => c.id === obs.coachId);
  const showOverseasLicenceNote = isOverseasLicence(coach?.level);
  const isDraft = obs.status === "draft";
  const obsSessionNumber = (obs.courseNumber && obs.coachId) ? computeSessionNumber(observations, obs.coachId, obs.courseNumber, obs.id, obs.date) : null;

  function handlePrintPdf() {
    const win = window.open("", "_blank");
    if (!win) {
      alert("Please allow pop-ups for this site to download a PDF.");
      return;
    }
    win.document.write(buildSingleObservationHtml(obs));
    win.document.close();
  }

  const [savingPdf, setSavingPdf] = useState(false);

  async function handleSavePdf() {
    setSavingPdf(true);
    try {
      // Same HTML used for Print, minus the auto-print script — we're
      // rendering this off-screen to capture, not opening it as a page.
      const htmlContent = buildSingleObservationHtml(obs).replace(
        /<script>window\.onload[\s\S]*?<\/script>/, ""
      );
      const filename = `${(obs.coachName || "observation").replace(/[^a-z0-9]+/gi, "-")}-report.pdf`;
      await saveHtmlAsPdf(htmlContent, filename);
    } catch (e) {
      alert("Couldn't generate the PDF file — try Print instead, then choose Save as PDF from the print dialog.");
    }
    setSavingPdf(false);
  }

  function resetReopenAuth() {
    setShowReopenAuth(false);
    setReopenName(""); setReopenPin(""); setReopenError(""); setReopening(false);
  }

  async function handleReopenSubmit() {
    setReopenError("");
    setReopening(true);
    try {
      const { match, error: verifyError } = await verifyAdmin(reopenName, reopenPin, "Reopen course");
      if (!match) {
        setReopenError(verifyError || "Incorrect admin name or PIN.");
        setReopening(false);
        return;
      }
      if (!adminHasCourseAccess(match, obs.courseNumber, obs.memberFederation)) {
        setReopenError("You don't have access to reopen this report — check with an MF Admin (TD/CEM) or Full Admin for your federation.");
        setReopening(false);
        return;
      }
      resetReopenAuth();
      onEditDraft(obs);
    } catch (e) {
      setReopenError("Could not verify admin credentials. Try again.");
      setReopening(false);
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between">
        <button onClick={onBack} className="flex items-center gap-1.5 text-sm text-slate-500 hover:text-slate-700">
          <ChevronLeft className="w-4 h-4" /> Back
        </button>
        <div className="flex items-center gap-2">
          <button onClick={handleSavePdf} disabled={savingPdf}
            className="flex items-center gap-1.5 text-sm font-semibold text-emerald-700 border border-emerald-300 px-3 py-1.5 rounded-lg hover:bg-emerald-50 disabled:opacity-50">
            <FileText className="w-4 h-4" /> {savingPdf ? "Saving..." : "Save PDF"}
          </button>
          <button onClick={handlePrintPdf} className="flex items-center gap-1.5 text-sm font-semibold text-slate-600 border border-slate-300 px-3 py-1.5 rounded-lg hover:bg-slate-100">
            <FileText className="w-4 h-4" /> Print
          </button>
        </div>
      </div>

      {isDraft && (
        <div className="bg-amber-50 border border-amber-300 rounded-lg p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Clock className="w-4 h-4 text-amber-600 shrink-0" />
            <p className="text-sm text-amber-800">This is a saved draft. It won't appear in History until submitted.</p>
          </div>
          <div className="flex items-center gap-2">
            <button onClick={() => onEditDraft(obs)} className="flex items-center gap-1.5 text-sm font-semibold text-amber-800 border border-amber-300 px-3 py-1.5 rounded-lg hover:bg-amber-100">
              <Pencil className="w-3.5 h-3.5" /> Edit Observation
            </button>
            <button onClick={() => onSubmitDraft(obs.id)} className="flex items-center gap-1.5 text-sm font-semibold bg-emerald-600 text-white px-3 py-1.5 rounded-lg hover:bg-emerald-700">
              <Check className="w-3.5 h-3.5" /> Submit to History
            </button>
          </div>
        </div>
      )}

      {!isDraft && onEditDraft && (
        <div className="bg-slate-50 border border-slate-200 rounded-lg p-3">
          {!showReopenAuth ? (
            <button onClick={() => setShowReopenAuth(true)} className="flex items-center gap-1.5 text-sm font-semibold text-slate-600 hover:text-slate-800">
              <Pencil className="w-3.5 h-3.5" /> Reopen for Editing (Admin)
            </button>
          ) : (
            <div className="space-y-2">
              <p className="text-xs text-slate-500">This report has already been submitted. Enter an admin name and PIN to reopen it for editing.</p>
              <div className="grid sm:grid-cols-2 gap-2">
                <input value={reopenName} onChange={e => { setReopenName(e.target.value); setReopenError(""); }} placeholder="Admin name"
                  className={`border rounded-lg px-3 py-2 text-sm ${reopenError ? "border-red-400" : "border-slate-300"}`} />
                <input type="password" inputMode="numeric" maxLength={6} value={reopenPin}
                  onChange={e => { setReopenPin(e.target.value.replace(/\D/g, "").slice(0, 6)); setReopenError(""); }} placeholder="Admin PIN"
                    onKeyDown={e => { if (e.key === "Enter") handleReopenSubmit(); }}
                  className={`border rounded-lg px-3 py-2 text-sm text-center tracking-widest ${reopenError ? "border-red-400" : "border-slate-300"}`} />
              </div>
              {reopenError && <p className="text-xs text-red-600">{reopenError}</p>}
              <div className="flex items-center gap-2">
                <button onClick={handleReopenSubmit} disabled={reopening}
                  className="text-sm font-semibold text-indigo-600 hover:text-indigo-700 whitespace-nowrap disabled:opacity-50">
                  {reopening ? "Checking..." : "Reopen Report"}
                </button>
                <button onClick={resetReopenAuth} className="text-sm text-slate-500 hover:text-slate-700 whitespace-nowrap">Cancel</button>
              </div>
            </div>
          )}
        </div>
      )}

      <div className="bg-white rounded-xl border border-slate-200 p-6 space-y-6">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-4">
          <div>
            <h2 className="text-xl font-bold text-slate-900">Coaching Observation Report</h2>
            <p className="text-sm text-slate-500">{obs.coachName}</p>
            {obs.sharedSessionId && obs.sharedWithName && (
              <p className="text-xs font-semibold text-indigo-700 mt-0.5">Joint session with {obs.sharedWithName}</p>
            )}
          </div>
          <span className={`text-xs font-semibold px-3 py-1.5 rounded-full ${obs.sessionType === "formal" ? "bg-indigo-100 text-indigo-700" : "bg-slate-100 text-slate-600"}`}>
            {obs.sessionType === "formal" ? `Formal · ${obs.formalCourseName}${obs.courseNumber ? ` (#${obs.courseNumber})` : ""}${obs.diplomaBlock ? ` · ${obs.diplomaBlock}` : ""}` : "Informal Club Session"}
          </span>
        </div>

        {obsSessionNumber && (
          <p className="text-xs text-slate-500 -mt-3">Session {obsSessionNumber} for {obs.coachName} on Course #{obs.courseNumber}</p>
        )}

        <div className="grid grid-cols-3 gap-4 text-sm">
          <div><p className="text-[10px] font-bold uppercase tracking-wide text-indigo-600">Coach</p><p className="font-medium text-slate-800">{obs.coachName}</p></div>
          <div><p className="text-[10px] font-bold uppercase tracking-wide text-indigo-600">{obs.educatorRole || "Coach Education Tutor (CET)"}</p><p className="font-medium text-slate-800"><CetName name={obs.coachEducatorName} /></p></div>
          <div><p className="text-[10px] font-bold uppercase tracking-wide text-indigo-600">Date</p><p className="font-medium text-slate-800">{new Date(obs.date).toLocaleDateString("en-GB")}</p></div>
        </div>
        {obs.ageGroup && <p className="text-sm text-slate-500">Context: {obs.ageGroup}</p>}

        {obs.keyOutcomesFocus && (
          <div className="rounded-lg border border-indigo-100 bg-indigo-50/50 p-3">
            <p className="text-xs font-semibold text-indigo-700 mb-1">Key Outcomes Focus (from IDP)</p>
            <p className="text-sm text-slate-700 whitespace-pre-wrap">{obs.keyOutcomesFocus}</p>
          </div>
        )}

        {obs.sessionPlan && (
          <div>
            <h3 className="text-sm font-bold text-slate-800 mb-3 flex items-center gap-2"><ClipboardList className="w-4 h-4" /> Session Plan</h3>
            {obs.sessionTopic && (
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 mb-3">
                <p className="text-xs font-semibold text-slate-500 mb-1">Session Topic</p>
                <p className="text-sm text-slate-700">{obs.sessionTopic}</p>
              </div>
            )}
            {obs.sessionPlan.sessionObjective && (
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 mb-3">
                <p className="text-xs font-semibold text-slate-500 mb-1">Session Objective</p>
                <p className="text-sm text-slate-700 whitespace-pre-wrap">{obs.sessionPlan.sessionObjective}</p>
              </div>
            )}
            <div className="grid sm:grid-cols-2 gap-3">
              {SESSION_PLAN_FIELDS.filter(f => {
                if (f.key === "sizeOfPitch") return !!(obs.sessionPlan.pitchLength || obs.sessionPlan.pitchWidth);
                return (obs.sessionPlan[f.key] || "").toString().trim().length > 0;
              }).map(f => (
                <div key={f.key} className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                  <p className="text-xs font-semibold text-slate-500 mb-1">{f.label}</p>
                  {f.key === "sizeOfPitch" ? (
                    <p className="text-sm text-slate-700">
                      {obs.sessionPlan.pitchLength || obs.sessionPlan.pitchWidth
                        ? `${obs.sessionPlan.pitchLength || "—"} x ${obs.sessionPlan.pitchWidth || "—"}`
                        : "—"}
                    </p>
                  ) : (
                    <p className="text-sm text-slate-700 whitespace-pre-wrap">{obs.sessionPlan[f.key] || "—"}</p>
                  )}
                </div>
              ))}
              {obs.sessionPlan.typeOfSession && obs.sessionPlan.typeOfSession.length > 0 && (
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 sm:col-span-2">
                  <p className="text-xs font-semibold text-slate-500 mb-1.5">Type of Session</p>
                  <div className="flex gap-1.5 flex-wrap mb-2">
                    {obs.sessionPlan.typeOfSession.map(t => (
                      <span key={t} className="text-xs font-medium px-2 py-0.5 rounded-full bg-slate-200 text-slate-700">{t}</span>
                    ))}
                  </div>
                  {obs.sessionPlan.progressiveType && obs.sessionPlan.progressiveType.length > 0 && (
                    <p className="text-xs text-slate-500 mb-1">Progressive type: {obs.sessionPlan.progressiveType.join(", ")}</p>
                  )}
                  {obs.sessionPlan.pppType && obs.sessionPlan.pppType.length > 0 && (
                    <p className="text-xs text-slate-500">PPP type: {obs.sessionPlan.pppType.join(", ")}</p>
                  )}
                </div>
              )}
              {obs.sessionPlan.pitchGeography && obs.sessionPlan.pitchGeography.length > 0 && (
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                  <p className="text-xs font-semibold text-slate-500 mb-1">Pitch Geography</p>
                  <p className="text-sm text-slate-700 whitespace-pre-wrap">
                    {obs.sessionPlan.pitchGeography.map(g => g === "Other" ? (obs.sessionPlan.pitchGeographyOther || "Other") : g).join(", ")}
                  </p>
                </div>
              )}
              {obs.sessionPlan.zonesUsed && obs.sessionPlan.zonesUsed.length > 0 && (
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 sm:col-span-2">
                  <p className="text-xs font-semibold text-slate-500 mb-1">Areas / Zones Used</p>
                  <p className="text-sm text-slate-700 mb-2">{obs.sessionPlan.zonesUsed.join(", ")}</p>
                  <div className="bg-slate-900 rounded-lg p-3">
                    <PitchZoneDiagram selectedZones={obs.sessionPlan.zonesUsed} />
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {obs.sochangeit && (
          <div>
            <h3 className="text-sm font-bold text-slate-800 mb-3 flex items-center justify-between">
              <span className="flex items-center gap-2"><ListChecks className="w-4 h-4" /> SOCHANGEIT Evidence</span>
              <span className="text-xs font-medium text-slate-500">
                {SOCHANGEIT_ITEMS.filter(i => obs.sochangeit[i.key]).length}/{SOCHANGEIT_ITEMS.length} ticked · does not affect score
              </span>
            </h3>
            <div className="grid sm:grid-cols-2 gap-2">
              {SOCHANGEIT_ITEMS.map(item => {
                const checked = !!obs.sochangeit[item.key];
                return (
                  <div key={item.key} className={`flex items-center gap-2 px-3 py-2 rounded-lg border ${checked ? "border-indigo-200 bg-indigo-50" : "border-slate-200 bg-slate-50"}`}>
                    <span className={`w-4 h-4 rounded flex items-center justify-center shrink-0 ${checked ? "bg-indigo-600" : "bg-slate-300"}`}>
                      {checked && <Check className="w-3 h-3 text-white" />}
                    </span>
                    <span className="text-sm text-slate-700">{item.label}</span>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {obs.cetNotes && (
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-4">
            <p className="text-sm font-bold text-slate-800 mb-1.5">General Notes</p>
            <p className="text-sm text-slate-600 whitespace-pre-wrap">{obs.cetNotes}</p>
          </div>
        )}

        {obs.areas && (
          <div>
            <h3 className="text-sm font-bold text-slate-800 mb-3 flex items-center justify-between">
              <span className="flex items-center gap-2"><ListChecks className="w-4 h-4" /> Assessment Scoring</span>
              <span className="text-sm font-bold text-slate-900">{total} / {MAX_TOTAL_SCORE}</span>
            </h3>
            <div className="grid sm:grid-cols-2 gap-3">
              {ASSESSMENT_AREAS.map(a => {
                const data = obs.areas[a.key] || { score: null, notes: "" };
                const lvl = SCORE_LEVELS.find(l => l.value === data.score);
                return (
                  <div key={a.key} className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                    <div className="flex items-center justify-between mb-1">
                      <p className="text-sm font-semibold text-slate-800">{a.label}</p>
                      <span className={`text-xs font-medium px-2 py-0.5 rounded-full border ${lvl?.color || "bg-slate-100 text-slate-500 border-slate-200"}`}>
                        {lvl ? `${lvl.value} · ${lvl.label}` : "—"}
                      </span>
                    </div>
                    <p className="text-xs text-slate-500 mb-1">{a.desc}</p>
                    {typeof data.score === "number" && (
                      <p className="text-xs text-slate-500 italic mb-1.5">{a.descriptors[data.score]}</p>
                    )}
                    <p className="text-sm text-slate-600">{data.notes || "No evidence recorded."}</p>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        <div className="grid sm:grid-cols-2 gap-4">
          <div>
            <h3 className="text-sm font-bold text-slate-800 mb-2">Strengths</h3>
            <p className="text-sm text-slate-600 bg-emerald-50 rounded-lg p-3 whitespace-pre-wrap">{obs.strengths || "—"}</p>
          </div>
          <div>
            <h3 className="text-sm font-bold text-slate-800 mb-2">Areas for Development</h3>
            <p className="text-sm text-slate-600 bg-amber-50 rounded-lg p-3 whitespace-pre-wrap">{areasForDevelopmentText || "—"}</p>
          </div>
        </div>

        {(obs.diplomaThreshold != null || obs.assessmentOutcome) && (
          <div className="grid sm:grid-cols-2 gap-3">
            {obs.diplomaThreshold != null && (
              <div className={`rounded-lg border p-3 ${total >= obs.diplomaThreshold ? "border-emerald-200 bg-emerald-50" : "border-red-200 bg-red-50"}`}>
                <p className="text-xs text-slate-500">Final Score vs. {obs.formalCourseName} threshold</p>
                <p className={`text-base font-bold ${total >= obs.diplomaThreshold ? "text-emerald-700" : "text-red-700"}`}>
                  {total}/{MAX_TOTAL_SCORE} <span className="text-xs font-normal text-slate-500">(min. {obs.diplomaThreshold} required)</span>
                </p>
              </div>
            )}
            {obs.assessmentOutcome && (
              <div className="rounded-lg border border-slate-200 p-3 flex items-center justify-between">
                <p className="text-xs text-slate-500">{obs.sessionType === "informal" ? "Assessment Outcome (Indicative)" : "Assessment Outcome"}</p>
                <span className={`text-sm font-bold px-3 py-1 rounded-full ${outcomeColor}`}>{obs.assessmentOutcome}</span>
              </div>
            )}
          </div>
        )}

        {obs.assessmentOutcome === "Highly Competent" && obs.potentialPathways && obs.potentialPathways.length > 0 && (
          <div className="rounded-lg border border-violet-200 bg-violet-50 p-4">
            <p className="text-sm font-bold text-violet-800 mb-2">Potential Future Pathways</p>
            <div className="flex gap-1.5 flex-wrap">
              {obs.potentialPathways.map(p => (
                <span key={p} className="text-xs font-semibold px-2.5 py-1 rounded-full bg-violet-100 text-violet-800 border border-violet-300">{p}</span>
              ))}
            </div>
          </div>
        )}

        <div>
          <h3 className="text-sm font-bold text-slate-800 mb-3 flex items-center gap-2"><TrendingUp className="w-4 h-4" /> Development Plan</h3>
          {obs.planNotes && (
            <div className="mb-3">
              <p className="text-xs font-medium text-slate-500 mb-1">Coach Educator's notes</p>
              <p className="text-sm text-slate-600 bg-slate-50 rounded-lg p-3 whitespace-pre-wrap">{obs.planNotes}</p>
            </div>
          )}
          {obs.actionPlan && obs.actionPlan.some(a => a && a.trim()) && (
            <div>
              <p className="text-xs font-medium text-slate-500 mb-1">Coach's Action Plan</p>
              <ol className="space-y-1.5">
                {obs.actionPlan.map((a, i) => a && a.trim() ? (
                  <li key={i} className="text-sm text-slate-700 bg-slate-50 rounded-lg p-2.5 flex gap-2">
                    <span className="font-semibold text-slate-500">{i + 1}.</span> {a}
                  </li>
                ) : null)}
              </ol>
            </div>
          )}
          {!obs.planNotes && (!obs.actionPlan || !obs.actionPlan.some(a => a && a.trim())) && (
            <p className="text-sm text-slate-500">No specific plan items recorded.</p>
          )}
        </div>

        {(obs.coachEducatorName || obs.assessorSignature) && (
          <div className="border-t border-slate-100 pt-4 grid sm:grid-cols-2 gap-4">
            <div>
              <p className="text-xs text-slate-500">{obs.educatorRole || "Coach Education Tutor (CET)"} Name</p>
              <p className="text-sm font-medium text-slate-800">{obs.coachEducatorName ? <CetName name={obs.coachEducatorName} /> : "—"}</p>
            </div>
            <div>
              <p className="text-xs text-slate-500">Assessor Signature</p>
              <p className="text-base italic text-slate-700" style={{ fontFamily: "cursive" }}>{obs.assessorSignature || "—"}</p>
            </div>
          </div>
        )}

        {showOverseasLicenceNote && (
          <div className="bg-amber-50 border border-amber-300 rounded-lg p-4 flex items-start gap-2">
            <AlertCircle className="w-4 h-4 text-amber-600 mt-0.5 shrink-0" />
            <p className="text-sm text-amber-800">
              Transfer your overseas Licence to an AFC/FA Diploma. Contact{" "}
              <a href="mailto:technical@footballaustralia.com.au" className="underline font-medium">technical@footballaustralia.com.au</a> immediately.
            </p>
          </div>
        )}

        <div className="border-t border-slate-100 pt-4 text-center">
          <p className="text-xs text-slate-500">
            CODA was created by Craig Moore. For additional information, suggested changes or any query contact{" "}
            <a href="mailto:craigianmoore@gmail.com" className="underline">craigianmoore@gmail.com</a>
          </p>
        </div>
      </div>
    </div>
  );
}

function DataExportTool() {
  const [output, setOutput] = useState("");
  const [status, setStatus] = useState("");

  // Reads straight from Supabase now (rather than window.storage) — this is
  // mainly a backup/portability tool at this point (there's no other
  // artifact to move data to any more), but kept working since it's a handy
  // one-click JSON snapshot of everything in the database.
  async function handleExport() {
    setStatus("Exporting...");
    const allData = {};
    const failedKeys = [];
    try {
      for (const key of CODA_STORAGE_KEYS) {
        try {
          if (COLLECTION_TABLE_MAP[key]) {
            allData[key] = await loadCollectionSb(COLLECTION_TABLE_MAP[key]);
          } else {
            allData[key] = await kvGet(key);
          }
        } catch (e) {
          allData[key] = null;
          failedKeys.push(key);
        }
      }
      setOutput(JSON.stringify(allData, null, 2));
      setStatus(failedKeys.length
        ? `Exported ${CODA_STORAGE_KEYS.length} keys, but couldn't read: ${failedKeys.join(", ")}.`
        : `Exported ${CODA_STORAGE_KEYS.length} keys. Copy the box below to keep as a backup, or paste into Import Data to restore.`);
    } catch (err) {
      setStatus("Export failed: " + err.message);
    }
  }

  return (
    <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 space-y-2">
      <p className="text-sm font-semibold text-amber-800">Export Data (backup)</p>
      <p className="text-xs text-amber-700">Pulls every coach, course, CET, observation, and setting out of the database as clean, readable JSON — useful as a manual backup, or for moving data into a different CODA deployment's Import tool.</p>
      <button onClick={handleExport} className="bg-amber-600 text-white px-3 py-2 rounded-lg text-sm font-semibold hover:bg-amber-700">
        Export CODA Data
      </button>
      {status && <p className="text-xs text-amber-800">{status}</p>}
      {output && (
        <textarea readOnly value={output} onClick={e => e.target.select()}
          className="w-full h-48 font-mono text-xs p-2 border border-amber-300 rounded-lg bg-white" />
      )}
    </div>
  );
}

function DataImportTool({ onImported }) {
  const [input, setInput] = useState("");
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [importing, setImporting] = useState(false);

  async function handleImport() {
    setError(""); setStatus("");
    let parsed;
    try {
      parsed = JSON.parse(input);
    } catch (e) {
      setError("That doesn't look like valid JSON — make sure you copied the full export text.");
      return;
    }
    const foundKeys = CODA_STORAGE_KEYS.filter(k => Object.prototype.hasOwnProperty.call(parsed, k) && parsed[k] != null);
    if (foundKeys.length === 0) {
      setError("No recognised CODA data keys found in that JSON.");
      return;
    }
    setImporting(true);
    const failedKeys = [];
    try {
      for (const key of foundKeys) {
        try {
          // The old Claude-artifact CODA double-encoded its export: every
          // key's value is itself a JSON *string* (e.g. "coaches": "[{...}]"
          // instead of "coaches": [{...}]) rather than the parsed value
          // directly. Un-wrap that first, for every key, before anything
          // else — this affects collections and settings alike.
          let raw = parsed[key];
          if (typeof raw === "string") {
            try { raw = JSON.parse(raw); } catch { /* not JSON — leave as-is */ }
          }
          if (COLLECTION_TABLE_MAP[key]) {
            const table = COLLECTION_TABLE_MAP[key];
            // Also tolerate a collection stored as an object keyed by id
            // rather than a plain array, and records missing an id.
            const asArray = Array.isArray(raw) ? raw : (raw && typeof raw === "object" ? Object.values(raw) : []);
            const withIds = asArray.map(item => (item && typeof item === "object" && !item.id) ? { ...item, id: uid() } : item);
            await mergeCollectionSb(table, withIds);
          } else {
            await kvSet(key, raw);
          }
        } catch (e) {
          failedKeys.push(key);
        }
      }
      if (failedKeys.length) {
        setError(`Some keys failed to import: ${failedKeys.join(", ")}. The rest were saved — try again for just those, or re-run the whole import.`);
      } else {
        setStatus(`Imported ${foundKeys.length} key(s): ${foundKeys.join(", ")}. Reloading...`);
        setTimeout(() => window.location.reload(), 1200);
      }
    } catch (err) {
      setError("Import failed: " + err.message);
    }
    setImporting(false);
  }

  return (
    <div className="rounded-lg border border-sky-300 bg-sky-50 p-3 space-y-2">
      <p className="text-sm font-semibold text-sky-800">Import Data (restore from backup)</p>
      <p className="text-xs text-sky-700">Paste JSON produced by the Export Data tool. This adds new records and updates any existing ones with a matching ID — it never deletes records that aren't in the pasted file, so anything added directly in the app since your backup was taken stays safe.</p>
      <textarea value={input} onChange={e => setInput(e.target.value)} rows={6} placeholder="Paste exported JSON here..."
        className="w-full font-mono text-xs p-2 border border-sky-300 rounded-lg bg-white" />
      <button onClick={handleImport} disabled={importing || !input.trim()}
        className="bg-sky-600 text-white px-3 py-2 rounded-lg text-sm font-semibold hover:bg-sky-700 disabled:bg-slate-300">
        {importing ? "Importing..." : "Import Data"}
      </button>
      {error && <p className="text-xs text-red-600">{error}</p>}
      {status && <p className="text-xs text-emerald-700">{status}</p>}
    </div>
  );
}

// Admin compliance reminders. Nothing shows unless a WWCC or First Aid date has expired or
// expires within 30 days; the full list of every CET's dates sits in a collapsed dropdown.
function ComplianceReminders({ educators }) {
  const all = [];
  (educators || []).forEach(c => {
    [["WWCC", c.wwccExpiry], ["First Aid", c.firstAidExpiry]].forEach(([what, iso]) => {
      all.push({ id: c.id + what, name: c.name, what, iso: iso || "", st: expiryStatus(iso) });
    });
  });
  const due = all.filter(i => i.st === "expired" || i.st === "soon").sort((a, b) => a.iso.localeCompare(b.iso));
  const rest = [...all].sort((a, b) => a.name.localeCompare(b.name) || a.what.localeCompare(b.what));
  const statusText = (i) => i.st === "none" ? "not recorded" : `${i.st === "expired" ? "expired" : "expires"} ${fmtGbDate(i.iso)}`;
  return (
    <div className="border-t border-slate-100 pt-3 space-y-2">
      {due.length > 0 && (
        <div className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2" role="alert">
          <p className="text-sm font-semibold text-amber-900">{due.length} CET compliance date{due.length === 1 ? "" : "s"} expired or expiring within 30 days</p>
          <div className="flex flex-wrap gap-1.5 mt-1.5">
            {due.map(i => (
              <span key={i.id} className={`text-xs font-medium px-2.5 py-1 rounded-full ${EXPIRY_STYLE[i.st]}`}>{i.name} · {i.what} {statusText(i)}</span>
            ))}
          </div>
        </div>
      )}
      <details className="group">
        <summary className="text-xs font-semibold text-slate-600 cursor-pointer select-none">All CET WWCC and First Aid dates ({rest.length / 2 || 0} CETs)</summary>
        <div className="mt-2 max-h-64 overflow-y-auto border border-slate-200 rounded-lg divide-y divide-slate-100">
          {rest.length === 0 ? <p className="text-xs text-slate-500 p-2">No CETs yet.</p> : rest.map(i => (
            <div key={i.id} className="flex items-center justify-between gap-2 px-3 py-1.5 text-xs">
              <span className="text-slate-700">{i.name} · {i.what}</span>
              <span className={`font-semibold px-2 py-0.5 rounded-full ${EXPIRY_STYLE[i.st]}`}>{statusText(i)}</span>
            </div>
          ))}
        </div>
      </details>
    </div>
  );
}

// Summary for one Member Federation: courses by level, coaches attended, pass rate.
// "Attended" = a coach with any attendance recorded on the course; "passed" = every
// requirement complete (attendance 100%, all coursework done, no unresolved NYC).
function MfSummaryPanel({ mfKey, completedTasks, coaches }) {
  const color = memberFederationColor(mfKey);
  const tasks = (completedTasks || []).filter(t => (t.memberFederation || "") === mfKey);
  const topicsOf = (id) => (coaches.find(c => c.id === id) || {}).topics;
  const groups = groupCoursesByNumber(tasks);
  const rows = COURSE_LEVEL_GROUP_ORDER.map(level => {
    const gs = groups.filter(g => courseLevelGroup(g.courseTitle) === level);
    const recs = gs.flatMap(g => g.records).filter(r => (r.attendancePercent || 0) > 0);
    const passed = recs.filter(r => isCoachFullyComplete(r, topicsOf(r.coachId))).length;
    return { level, courses: gs.length, attended: recs.length, passed, rate: recs.length ? Math.round((passed / recs.length) * 100) : null };
  }).filter(r => r.courses > 0);
  const tot = rows.reduce((a, r) => ({ courses: a.courses + r.courses, attended: a.attended + r.attended, passed: a.passed + r.passed }), { courses: 0, attended: 0, passed: 0 });
  const totRate = tot.attended ? Math.round((tot.passed / tot.attended) * 100) : null;
  const maxAttended = Math.max(1, ...rows.map(r => r.attended));
  const Tile = ({ label, value }) => (
    <div className="bg-white border border-slate-200 rounded-lg px-3 py-2 text-center">
      <p className="text-lg font-bold text-slate-900">{value}</p>
      <p className="text-[11px] text-slate-500">{label}</p>
    </div>
  );
  const Bar = ({ pct, text }) => (
    <div className="flex items-center gap-2 flex-1 min-w-0">
      <div className="flex-1 h-3 bg-slate-100 rounded-r-full overflow-hidden" role="img" aria-label={text}>
        <div className="h-full rounded-r-full" style={{ width: `${Math.max(pct, pct > 0 ? 2 : 0)}%`, background: color }} />
      </div>
      <span className="text-xs font-semibold text-slate-700 w-20 text-right shrink-0">{text}</span>
    </div>
  );
  return (
    <div className="w-full mt-2 mb-1 border border-slate-200 bg-slate-50 rounded-xl p-3 space-y-3" style={{ borderLeft: `4px solid ${color}` }}>
      {rows.length === 0 ? (
        <p className="text-xs text-slate-500">No course records are tagged to this federation yet.</p>
      ) : (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            <Tile label="Courses" value={tot.courses} />
            <Tile label="Coaches attended" value={tot.attended} />
            <Tile label="Passed" value={tot.passed} />
            <Tile label="Pass rate" value={totRate == null ? "—" : `${totRate}%`} />
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead><tr className="text-left text-slate-500">
                <th className="py-1 pr-3 font-medium">Level</th><th className="py-1 pr-3 font-medium text-right">Courses</th>
                <th className="py-1 pr-3 font-medium text-right">Attended</th><th className="py-1 pr-3 font-medium text-right">Passed</th><th className="py-1 font-medium text-right">Pass rate</th>
              </tr></thead>
              <tbody>{rows.map(r => (
                <tr key={r.level} className="border-t border-slate-200 text-slate-700">
                  <td className="py-1 pr-3 font-medium">{r.level}</td><td className="py-1 pr-3 text-right">{r.courses}</td>
                  <td className="py-1 pr-3 text-right">{r.attended}</td><td className="py-1 pr-3 text-right">{r.passed}</td>
                  <td className="py-1 text-right">{r.rate == null ? "—" : `${r.rate}%`}</td>
                </tr>))}</tbody>
            </table>
          </div>
          <div className="grid sm:grid-cols-2 gap-4">
            <div>
              <p className="text-[11px] font-semibold text-slate-600 mb-1.5">Coaches attended, by level</p>
              <div className="space-y-1.5">{rows.map(r => (
                <div key={r.level} className="flex items-center gap-2"><span className="text-[11px] text-slate-600 w-28 shrink-0 truncate">{r.level}</span>
                  <Bar pct={(r.attended / maxAttended) * 100} text={String(r.attended)} /></div>))}</div>
            </div>
            <div>
              <p className="text-[11px] font-semibold text-slate-600 mb-1.5">Pass rate, by level</p>
              <div className="space-y-1.5">{rows.map(r => (
                <div key={r.level} className="flex items-center gap-2"><span className="text-[11px] text-slate-600 w-28 shrink-0 truncate">{r.level}</span>
                  <Bar pct={r.rate || 0} text={r.rate == null ? "—" : `${r.rate}% (${r.passed}/${r.attended})`} /></div>))}</div>
            </div>
          </div>
          <p className="text-[10px] text-slate-500">Attended = coaches with any attendance recorded. Passed = attendance 100%, all coursework complete, no unresolved Not Yet Competent.</p>
        </>
      )}
    </div>
  );
}

function HistoryTab({ coaches, educators, observations, completedTasks, coachId, setCoachId, cetFilter, setCetFilter, onView, onClearHistory, onDeleteObservation, onDataRestored, adminSettings, saveAdminSettings, closedCourseNumbers = [], adminLockouts, recordAdminAttempt, autoOpenAdmin, onAutoOpenHandled, session }) {
  const [courseNumberFilter, setCourseNumberFilter] = useState("");
  const [courseTypeFilter, setCourseTypeFilter] = useState("");
  const [dateFromFilter, setDateFromFilter] = useState("");
  const [dateToFilter, setDateToFilter] = useState("");
  const [competenceFilter, setCompetenceFilter] = useState("");
  const [minScoreFilter, setMinScoreFilter] = useState("");
  const [maxScoreFilter, setMaxScoreFilter] = useState("");
  const [clearConfirmStep, setClearConfirmStep] = useState(false);
  const [confirmDeleteObsId, setConfirmDeleteObsId] = useState(null);
  const [expandedHistoryCourses, setExpandedHistoryCourses] = useState(() => new Set());
  const [exportAllCoaches, setExportAllCoaches] = useState(true);
  const [exportCoachIds, setExportCoachIds] = useState([]);

  function toggleExportCoach(id) {
    setExportCoachIds(prev => prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]);
  }

  const [showAdminPanel, setShowAdminPanel] = useState(false);

  useEffect(() => {
    if (autoOpenAdmin) {
      setShowAdminPanel(true);
      onAutoOpenHandled && onAutoOpenHandled();
    }
  }, [autoOpenAdmin]);
  const [panelAuthed, setPanelAuthed] = useState(false);
  // Credentials the admin used to unlock this panel. Kept only in memory and sent
  // with each save so the server can re-check who is changing what.
  const panelCredsRef = useRef(null);
  const [adminSaveError, setAdminSaveError] = useState("");
  const adminSaveErrorRef = useRef("");
  const removeConfirmRef = useRef(null);
  useEffect(() => { if (!panelAuthed) panelCredsRef.current = null; }, [panelAuthed]);
  async function commitAdminSettings(next, pins) {
    setAdminSaveError(""); adminSaveErrorRef.current = "";
    const c = panelCredsRef.current;
    const fail = (m) => { adminSaveErrorRef.current = m; setAdminSaveError(m); return false; };
    if (!c) return fail("Your Admin Settings session has expired — lock the panel and unlock it again, then retry.");
    try { await saveAdminSettings(next, pins, c); return true; }
    catch (e) { return fail(e.message || "Could not save admin settings."); }
  }
  const [signedInAdminName, setSignedInAdminName] = useState("");
  const [signedInAdminMatch, setSignedInAdminMatch] = useState(null);
  const [panelName, setPanelName] = useState("");
  const [panelPin, setPanelPin] = useState("");
  const [panelAuthError, setPanelAuthError] = useState(false);
  const [sessionHostBlockedMessage, setSessionHostBlockedMessage] = useState("");
  const [kickedOutMessage, setKickedOutMessage] = useState("");
  const [newPin, setNewPin] = useState("");
  const [newPinConfirm, setNewPinConfirm] = useState("");
  const [pinChangeError, setPinChangeError] = useState("");
  const [pinChangeSuccess, setPinChangeSuccess] = useState(false);
  const [editingAdminPinName, setEditingAdminPinName] = useState(null);
  const [editingAdminCoursesName, setEditingAdminCoursesName] = useState(null);
  // Closed courses are tucked away so long-running admins don't show lines of finished courses.
  const [showClosedFor, setShowClosedFor] = useState(() => new Set());
  const [showClosedOptions, setShowClosedOptions] = useState(false);
  const [mfSummaryKey, setMfSummaryKey] = useState(null);
  const isClosedCourse = (n) => (closedCourseNumbers || []).some(c => String(c) === String(n));
  const [editAdminMfSelection, setEditAdminMfSelection] = useState([]);
  const [editAdminCoordMfs, setEditAdminCoordMfs] = useState([]);
  const [editAdminCourseNumbers, setEditAdminCourseNumbers] = useState([]);
  const [editAdminCoursesError, setEditAdminCoursesError] = useState("");
  const [editAdminCoursesSuccessName, setEditAdminCoursesSuccessName] = useState("");
  const [editAdminPinValue, setEditAdminPinValue] = useState("");
  const [editAdminPinConfirm, setEditAdminPinConfirm] = useState("");
  const [editAdminPinError, setEditAdminPinError] = useState("");
  const [editAdminPinSuccessName, setEditAdminPinSuccessName] = useState("");
  const [confirmRemoveAdminName, setConfirmRemoveAdminName] = useState(null);
  const [removeAdminError, setRemoveAdminError] = useState("");
  // The "Remove X?" confirmation sits below the whole admin list, so bring it into view when it opens.
  useEffect(() => {
    if (confirmRemoveAdminName && removeConfirmRef.current) {
      try { removeConfirmRef.current.scrollIntoView({ behavior: "smooth", block: "center" }); } catch (e) {}
    }
  }, [confirmRemoveAdminName]);
  const [binOpen, setBinOpen] = useState(false);
  const [binLoading, setBinLoading] = useState(false);
  const [binItems, setBinItems] = useState(null);
  const [restoringKey, setRestoringKey] = useState(null);

  const BIN_TABLES = [
    { table: "coaches", label: "Coaches", masterOnly: false, nameOf: (i) => i.name },
    { table: "cets", label: "CETs", masterOnly: false, nameOf: (i) => i.name },
    { table: "observations", label: "Observations", masterOnly: false, nameOf: (i) => `${i.coachName || "Unknown coach"} — ${i.date ? new Date(i.date).toLocaleDateString("en-GB") : "no date"}` },
    { table: "completed_tasks", label: "Coaches Progress", masterOnly: false, nameOf: (i) => `${i.coachName || "Unknown coach"}${i.courseNumber ? ` — #${i.courseNumber}` : ""}` },
    { table: "cet_assessments", label: "CET Observations", masterOnly: false, nameOf: (i) => `${i.cetName || "Unknown CET"} — ${i.date ? new Date(i.date).toLocaleDateString("en-GB") : "no date"}` },
    { table: "rapa_assessments", label: "RAPA Risk Assessments", masterOnly: false, nameOf: (i) => `${i.session || "Untitled session"} — ${i.date ? new Date(i.date).toLocaleDateString("en-GB") : "no date"}` },
    { table: "rapa_incidents", label: "RAPA Incident Reports", masterOnly: false, nameOf: (i) => `${i.course || "Untitled course"} — ${i.incDate ? new Date(i.incDate).toLocaleDateString("en-GB") : "no date"}` },
  ];

  function daysRemaining(deletedAt) {
    const elapsed = Date.now() - new Date(deletedAt).getTime();
    return Math.max(0, Math.ceil((BIN_RETENTION_MS - elapsed) / (24 * 60 * 60 * 1000)));
  }

  function binItemInScope(tableKey, item) {
    if (iAmMaster) return true;
    // MF Admin only — CETs and Coaches both use memberFederations
    // (Coaches' is optional, so a coach with none set stays Master-only,
    // same as before); observations and completed tasks use a single
    // memberFederation.
    const mine = signedInAdminMatch.memberFederations || [];
    if (tableKey === "cets" || tableKey === "coaches") return (item.memberFederations || []).some(mf => mine.includes(mf));
    if (tableKey === "observations" || tableKey === "completed_tasks" || tableKey === "cet_assessments") return mine.includes(item.memberFederation);
    return false;
  }

  async function loadBin() {
    setBinLoading(true);
    try {
      const results = {};
      for (const { table } of BIN_TABLES) {
        results[table] = await loadBinnedItemsWithPurgeSb(table);
      }
      setBinItems(results);
    } catch (e) {
      setBinItems({});
    }
    setBinLoading(false);
  }

  function handleOpenBin() {
    setBinOpen(true);
    if (!binItems) loadBin();
  }

  async function handleRestore(table, item) {
    const key = `${table}:${item.id}`;
    setRestoringKey(key);
    try {
      await restoreRecordSb(table, item);
      setBinItems(prev => ({ ...prev, [table]: (prev[table] || []).filter(i => i.id !== item.id) }));
      if (onDataRestored) await onDataRestored();
    } catch (e) {
      alert("Couldn't restore this item — try again.");
    }
    setRestoringKey(null);
  }

  const [newAdminName, setNewAdminName] = useState("");
  const [adminPickerOpen, setAdminPickerOpen] = useState(false);
  const [newAdminPin, setNewAdminPin] = useState("");
  const [addAdminError, setAddAdminError] = useState("");
  const [newAdminRole, setNewAdminRole] = useState("master");
  const [newAdminMfSelection, setNewAdminMfSelection] = useState([]);
  const [newAdminCourseMfSelection, setNewAdminCourseMfSelection] = useState([]);
  const [newAdminCoordMfs, setNewAdminCoordMfs] = useState([]);
  const [newAdminCourseNumbers, setNewAdminCourseNumbers] = useState([]);
  const [resetAllPin, setResetAllPin] = useState("");
  const [resetAllPinConfirm, setResetAllPinConfirm] = useState("");
  const [resetAllError, setResetAllError] = useState("");
  const [resetAllSuccess, setResetAllSuccess] = useState(false);
  const [maxAdminsInput, setMaxAdminsInput] = useState("");
  const [maxAdminsError, setMaxAdminsError] = useState("");
  const [maxAdminsSuccess, setMaxAdminsSuccess] = useState(false);
  const [newAdminPinMode, setNewAdminPinMode] = useState("me");
  const [newAdminPinSelf, setNewAdminPinSelf] = useState("");
  const [newAdminPinSelfConfirm, setNewAdminPinSelfConfirm] = useState("");
  const [sessionHostNameInput, setSessionHostNameInput] = useState("");
  const [sessionHostError, setSessionHostError] = useState("");
  const [sessionHostSuccess, setSessionHostSuccess] = useState(false);

  const maxAdmins = adminSettings.maxAdmins || MAX_ADMINS;
  const [slotEdits, setSlotEdits] = useState({});
  const [slotMessage, setSlotMessage] = useState({ mf: "", error: "", ok: false });
  const iAmSessionHost = panelAuthed && isSessionHost(adminSettings, signedInAdminName);
  const iAmMaster = panelAuthed && isMasterAdmin(signedInAdminMatch);
  const iAmLead = panelAuthed && adminTier(signedInAdminMatch) === "lead";
  const iAmCoordinator = panelAuthed && adminTier(signedInAdminMatch) === "coordinator";
  // A MF Admin's role picker is hidden (they only ever add Course
  // Admins), so newAdminRole may still hold its unused "master" default —
  // this is what the form conditionals actually key off, not the raw state.
  const formEffectiveRole = iAmLead ? (newAdminRole === "coordinator" ? "coordinator" : "course") : newAdminRole;
  // MF Coordinators can view/manage things for their own federation (Bin,
  // Reopen Report, Export PDF, RAPA assessors) but — unlike MF Admin —
  // cannot add or remove other admins, and don't get Clear History,
  // Remove All CETs, or Merge Duplicate CETs (see adminHasMfAccess).
  const canManageAdmins = iAmMaster || iAmLead;
  // Course numbers known within a given MF, derived from Completed Tasks —
  // used to build the Course Admin course-number picker without relying on
  // free-typed numbers that could typo.
  function courseNumbersForMf(mfKey) {
    return [...new Set(
      completedTasks.filter(t => t.memberFederation === mfKey && (t.courseNumber || "").trim())
        .map(t => t.courseNumber.trim())
    )].sort((a, b) => courseNumericSort({ courseNumber: a }, { courseNumber: b }));
  }

  function observationCourseType(o) {
    if (o.sessionType === "informal") return "Informal";
    return courseLevelGroup(o.formalCourseName);
  }

  const courseNumberOptions = [...new Set(observations.map(o => (o.courseNumber || "").trim()).filter(Boolean))]
    .sort((a, b) => courseNumericSort({ courseNumber: a }, { courseNumber: b }));
  const courseTypeOptions = COURSE_LEVEL_GROUP_ORDER.filter(g => observations.some(o => observationCourseType(o) === g));
  const hasInformal = observations.some(o => o.sessionType === "informal");

  const filtered = observations.filter(o => {
    const total = totalForObs(o);
    if (coachId && o.coachId !== coachId) return false;
    if (cetFilter && (o.coachEducatorName || "").toLowerCase() !== cetFilter.toLowerCase()) return false;
    if (courseNumberFilter && !cnEq(o.courseNumber, courseNumberFilter)) return false;
    if (courseTypeFilter && observationCourseType(o) !== courseTypeFilter) return false;
    if (dateFromFilter && o.date < dateFromFilter) return false;
    if (dateToFilter && o.date > dateToFilter) return false;
    if (competenceFilter && (o.assessmentOutcome || "") !== competenceFilter) return false;
    if (minScoreFilter !== "" && (total == null || total < Number(minScoreFilter))) return false;
    if (maxScoreFilter !== "" && (total == null || total > Number(maxScoreFilter))) return false;
    if (!sessionCanSeeRecord(session, o.courseNumber, o.memberFederation, {
      noCourseOk: true,
      own: !!session && session.kind === "cet" && (o.coachEducatorName || "").trim().toLowerCase() === (session.name || "").trim().toLowerCase(),
    })) return false;
    return true;
  });
  const filtersActive = !!(coachId || cetFilter || courseNumberFilter || courseTypeFilter || dateFromFilter || dateToFilter || competenceFilter || minScoreFilter !== "" || maxScoreFilter !== "");

  function clearAllFilters() {
    setCoachId(null);
    setCetFilter("");
    setCourseNumberFilter("");
    setCourseTypeFilter("");
    setDateFromFilter("");
    setDateToFilter("");
    setCompetenceFilter("");
    setMinScoreFilter("");
    setMaxScoreFilter("");
  }

  function isAdminMatch(name) {
    return adminSettings.admins.some(a => a.name.trim().toLowerCase() === (name || "").trim().toLowerCase());
  }

  function handleClearHistory() {
    const mfScope = iAmMaster ? null : (signedInAdminMatch.memberFederations || []);
    onClearHistory(mfScope);
    setClearConfirmStep(false);
  }

  async function handleExportPdf() {
    let completedTasksData = [];
    try {
      completedTasksData = await loadCollectionSb("completed_tasks");
    } catch (e) {
      completedTasksData = [];
    }
    function findVideoLink(o) {
      if (!o.courseNumber) return "";
      const match = completedTasksData.find(t => t.coachId === o.coachId && cnEq(t.courseNumber, o.courseNumber));
      return match?.videoLink || "";
    }
    const includeCoach = (coachId) => exportAllCoaches || exportCoachIds.includes(coachId);
    // A MF Admin's export is limited to observations tagged to their own
    // Member Federation(s); a Course Admin's to just their assigned course
    // numbers. Completed Tasks records aren't tagged the same way, so as a
    // best-effort match, a scoped export only includes tasks for coaches
    // who also appear in that scoped observation set — not a perfect
    // filter, but avoids pulling in clearly unrelated attendance data.
    const filteredObservations = observations.filter(o => includeCoach(o.coachId) && adminHasCourseAccess(signedInAdminMatch, o.courseNumber, o.memberFederation));
    const scopedCoachIds = iAmMaster ? null : new Set(filteredObservations.map(o => o.coachId));
    const filteredCompletedTasks = completedTasksData.filter(t => includeCoach(t.coachId) && (!scopedCoachIds || scopedCoachIds.has(t.coachId)));
    const esc = (s) => (s || "").toString().replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    const sections = filteredObservations.map((o, idx) => {
      const total = totalForObs(o);
      const areaRows = o.areas
        ? ASSESSMENT_AREAS.map(a => {
            const d = o.areas[a.key] || {};
            const lvl = SCORE_LEVELS.find(l => l.value === d.score);
            return `<tr><td style="padding:4px 8px;border:1px solid #ddd;">${esc(a.label)}</td><td style="padding:4px 8px;border:1px solid #ddd;white-space:nowrap;">${lvl ? lvl.value + " · " + esc(lvl.label) : "—"}</td><td style="padding:4px 8px;border:1px solid #ddd;">${esc(d.notes) || "—"}</td></tr>`;
          }).join("")
        : "";
      const actionItems = (o.actionPlan || []).filter(a => a && a.trim());
      const pitchMap = o.sessionPlan?.zonesUsed?.length > 0
        ? `<div style="margin:14px 0;"><p style="font-size:13px;font-weight:600;margin-bottom:6px;">Pitch Zones Used</p>${buildPitchZoneSvg(o.sessionPlan.zonesUsed)}</div>`
        : "";
      return `
        <div style="${idx < filteredObservations.length - 1 ? "page-break-after: always;" : ""} font-family: -apple-system, Helvetica, Arial, sans-serif; padding: 28px; color: #1e293b;">
          ${o.sessionType === "formal" ? `<img src="https://brandfetch.com/api/og?id=idLpBhih9y&asset=idzJrgOR_U&icon=false" alt="Football Victoria" style="height:48px;margin-bottom:16px;display:block;" />` : ""}
          <h2 style="margin:0 0 2px 0;">Coaching Observation Report</h2>
          <p style="color:#64748b;margin:0 0 16px 0;">${esc(o.coachName) || "—"}</p>
          ${findVideoLink(o) ? `<p style="margin:0 0 16px 0;font-size:13px;"><strong>🎥 Video:</strong> <a href="${esc(findVideoLink(o))}" style="color:#4f46e5;">${esc(findVideoLink(o))}</a></p>` : ""}
          <table style="width:100%;font-size:13px;margin-bottom:14px;">
            <tr>
              <td><strong>Coach:</strong> ${esc(o.coachName) || "—"}</td>
              <td><strong>${esc(o.educatorRole) || "CET"}:</strong> ${esc(o.coachEducatorName) || "—"}</td>
              <td><strong>Date:</strong> ${o.date ? new Date(o.date).toLocaleDateString("en-GB") : "—"}</td>
            </tr>
          </table>
          <p style="font-size:13px;"><strong>Session Type:</strong> ${o.sessionType === "formal" ? `Formal · ${esc(o.formalCourseName)}` : "Informal"}${o.ageGroup ? " · " + esc(o.ageGroup) : ""}</p>
          ${areaRows ? `<h3 style="margin-top:18px;">Assessment Scoring (${total ?? "—"} / ${MAX_TOTAL_SCORE})</h3>
          <table style="width:100%;border-collapse:collapse;font-size:12px;margin-bottom:14px;">${areaRows}</table>` : ""}
          ${pitchMap}
          <h3 style="margin-top:18px;margin-bottom:4px;">Strengths</h3>
          <p style="font-size:13px;margin-top:0;">${esc(o.strengths) || "—"}</p>
          <h3 style="margin-top:14px;margin-bottom:4px;">Areas for Development</h3>
          <p style="font-size:13px;margin-top:0;">${esc(o.areas_feedback) || "—"}</p>
          ${o.planNotes ? `<h3 style="margin-top:14px;margin-bottom:4px;">Plan Notes</h3><p style="font-size:13px;margin-top:0;">${esc(o.planNotes)}</p>` : ""}
          ${actionItems.length > 0 ? `<h3 style="margin-top:14px;margin-bottom:4px;">Coach's Action Plan</h3>
          <ol style="font-size:13px;margin-top:0;">${actionItems.map(a => `<li>${esc(a)}</li>`).join("")}</ol>` : ""}
          ${o.assessmentOutcome ? `<p style="font-size:13px;margin-top:14px;"><strong>Outcome:</strong> ${esc(o.assessmentOutcome)}</p>` : ""}
        </div>
      `;
    }).join("");
    const completedTasksSections = filteredCompletedTasks.length > 0 ? `
      <div style="page-break-after: always; font-family: -apple-system, Helvetica, Arial, sans-serif; padding: 28px; color: #1e293b;">
        <h2 style="margin:0 0 12px 0;">Coaches Progress Summary</h2>
        <table style="width:100%;border-collapse:collapse;font-size:12px;">
          <thead>
            <tr>
              <th style="text-align:left;padding:6px 8px;border:1px solid #ddd;background:#f1f5f9;">Coach</th>
              <th style="text-align:left;padding:6px 8px;border:1px solid #ddd;background:#f1f5f9;">Course</th>
              <th style="text-align:left;padding:6px 8px;border:1px solid #ddd;background:#f1f5f9;">Attendance</th>
              <th style="text-align:left;padding:6px 8px;border:1px solid #ddd;background:#f1f5f9;">Online Modules</th>
              <th style="text-align:left;padding:6px 8px;border:1px solid #ddd;background:#f1f5f9;">Coursework</th>
              <th style="text-align:left;padding:6px 8px;border:1px solid #ddd;background:#f1f5f9;">Checkpoint</th>
              <th style="text-align:left;padding:6px 8px;border:1px solid #ddd;background:#f1f5f9;">Video</th>
            </tr>
          </thead>
          <tbody>
            ${filteredCompletedTasks.map(t => {
              const taskCoach = coaches.find(c => c.id === t.coachId);
              const { done, total } = courseworkProgress(t, taskCoach?.topics);
              return `<tr>
                <td style="padding:6px 8px;border:1px solid #ddd;">${esc(t.coachName)}</td>
                <td style="padding:6px 8px;border:1px solid #ddd;">${esc(t.courseTitle)}${t.courseNumber ? " (#" + esc(t.courseNumber) + ")" : ""}</td>
                <td style="padding:6px 8px;border:1px solid #ddd;">${t.attendancePercent}%</td>
                <td style="padding:6px 8px;border:1px solid #ddd;">${t.onlineModulesPercent || 0}%</td>
                <td style="padding:6px 8px;border:1px solid #ddd;">${total > 0 ? done + "/" + total : "—"}</td>
                <td style="padding:6px 8px;border:1px solid #ddd;">${esc(t.checkpoint) || "—"}</td>
                <td style="padding:6px 8px;border:1px solid #ddd;">${t.videoLink ? `<a href="${esc(t.videoLink)}" style="color:#4f46e5;">Watch</a>` : "—"}</td>
              </tr>`;
            }).join("")}
          </tbody>
        </table>
      </div>
    ` : "";
    const html = `<html><head><title>Observation History Export</title></head><body style="margin:0;">${completedTasksSections}${sections || '<p style="padding:28px;font-family:sans-serif;">No finished observations to export.</p>'}</body></html>`;
    downloadHtml(html, "observation-history.html");
  }

  function resetAdminPanel() {
    releaseAdminSessionIfMine();
    setShowAdminPanel(false);
    setPanelAuthed(false);
    setSignedInAdminName("");
    setSignedInAdminMatch(null);
    setPanelName(""); setPanelPin(""); setPanelAuthError(false);
    setSessionHostBlockedMessage(""); setKickedOutMessage("");
    setNewPin(""); setNewPinConfirm(""); setPinChangeError(""); setPinChangeSuccess(false);
    setNewAdminName(""); setNewAdminPin(""); setNewAdminPinSelf(""); setNewAdminPinSelfConfirm(""); setNewAdminPinMode("me"); setAddAdminError("");
    setNewAdminRole("master"); setNewAdminMfSelection([]);
    setNewAdminCourseMfSelection([]); setNewAdminCourseNumbers([]); setNewAdminCoordMfs([]);
    setConfirmRemoveAdminName(null); setRemoveAdminError("");
    setBinOpen(false); setBinItems(null); setBinLoading(false); setRestoringKey(null);
    setSessionHostNameInput(""); setSessionHostError(""); setSessionHostSuccess(false);
  }

  // Reads the shared Lead-Admin session lock straight from kv_settings
  // (not through React state), so the check is always against what's
  // ACTUALLY there right now — this is the one place staleness would
  // genuinely defeat the whole feature.
  async function readAdminSession() {
    return (await kvGet("adminSession")) || null;
  }

  async function releaseAdminSessionIfMine() {
    if (!signedInAdminName) return;
    try {
      const current = await readAdminSession();
      if (current && (current.activeAdmin || "").toLowerCase() === signedInAdminName.toLowerCase()) {
        await kvDelete("adminSession");
      }
    } catch (e) { /* best-effort — a stale session just gets overwritten by the next claim anyway */ }
  }

  async function handleFullPinReset() {
    setResetAllSuccess(false);
    if (!/^\d{6}$/.test(resetAllPin)) {
      setResetAllError("PIN must be exactly 6 digits.");
      return;
    }
    if (resetAllPin !== resetAllPinConfirm) {
      setResetAllError("PINs do not match.");
      return;
    }
    const pinsForAll = {};
    adminSettings.admins.forEach(a => { pinsForAll[a.name.trim().toLowerCase()] = resetAllPin; });
    if (!(await commitAdminSettings(adminSettings, pinsForAll))) return;
    if (panelCredsRef.current && pinsForAll[panelCredsRef.current.name.trim().toLowerCase()]) panelCredsRef.current = { ...panelCredsRef.current, pin: resetAllPin };
    setResetAllError("");
    setResetAllSuccess(true);
    setResetAllPin(""); setResetAllPinConfirm("");
  }

  async function handleSaveMaxAdmins() {
    setMaxAdminsSuccess(false);
    const n = parseInt(maxAdminsInput, 10);
    if (isNaN(n) || n < 1) {
      setMaxAdminsError("Enter a whole number of at least 1.");
      return;
    }
    if (n < adminSettings.admins.length) {
      setMaxAdminsError(`Can't be lower than the ${adminSettings.admins.length} admin(s) already on file.`);
      return;
    }
    if (!(await commitAdminSettings({ ...adminSettings, maxAdmins: n }))) return;
    setMaxAdminsError("");
    setMaxAdminsSuccess(true);
  }

  async function handleSaveMfSlots(mfKey) {
    const tier = adminTier(signedInAdminMatch);
    const editable = slotRolesEditableBy(tier);
    if (tier !== "master" && !(signedInAdminMatch.memberFederations || []).includes(mfKey)) {
      setSlotMessage({ mf: mfKey, error: "You can only change slots for your own Member Federation.", ok: false });
      return;
    }
    const nextForMf = { ...(adminSettings.mfSlots?.[mfKey] || {}) };
    for (const role of editable) {
      const raw = slotEdits[`${mfKey}:${role}`];
      if (raw === undefined) continue;
      const n = parseInt(raw, 10);
      if (isNaN(n) || n < 1) {
        setSlotMessage({ mf: mfKey, error: `${SLOT_ROLE_LABELS[role]} slots must be a whole number of at least 1.`, ok: false });
        return;
      }
      const used = mfSlotCount(adminSettings, mfKey, role);
      if (n < used) {
        setSlotMessage({ mf: mfKey, error: `Can't set ${SLOT_ROLE_LABELS[role]} slots below the ${used} already in use.`, ok: false });
        return;
      }
      nextForMf[role] = n;
    }
    if (!(await commitAdminSettings({ ...adminSettings, mfSlots: { ...(adminSettings.mfSlots || {}), [mfKey]: nextForMf } }))) return;
    setSlotEdits(prev => {
      const next = { ...prev };
      editable.forEach(r => delete next[`${mfKey}:${r}`]);
      return next;
    });
    setSlotMessage({ mf: mfKey, error: "", ok: true });
  }

  async function handleSetSessionHost() {
    setSessionHostSuccess(false);
    const name = sessionHostNameInput.trim();
    if (!name) { setSessionHostError("Enter the name of the admin to make Session Host."); return; }
    const targetAdmin = adminSettings.admins.find(a => a.name.trim().toLowerCase() === name.trim().toLowerCase());
    if (!targetAdmin) { setSessionHostError("That name doesn't match any admin currently on file."); return; }
    if (!isMasterAdmin(targetAdmin)) { setSessionHostError("Session Host can only be a Full Admin."); return; }
    if (!(await commitAdminSettings({ ...adminSettings, sessionHostName: targetAdmin.name }))) return;
    setSessionHostError("");
    setSessionHostSuccess(true);
    setSessionHostNameInput("");
  }

  async function handleUnlockPanel() {
    if (isLockedOut(adminLockouts, panelName)) {
      setPanelAuthError(true);
      return;
    }
    const { match } = await verifyAdmin(panelName, panelPin, "Open admin panel");
    if (!match) {
      setPanelAuthError(true);
      return;
    }

    // The exclusive "Session Host locks everyone else out" session applies
    // only among MA admins — MF-scoped admins work on disjoint slices
    // of data day-to-day, so there's no real conflict in letting them (and
    // Masters) work concurrently without blocking or kicking each other.
    if (isMasterAdmin(match)) {
      const iAmLead = isSessionHost(adminSettings, match.name);
      const current = await readAdminSession();
      if (current && current.activeAdmin && (current.activeAdmin.toLowerCase() !== match.name.toLowerCase()) && current.isLead && !iAmLead) {
        setSessionHostBlockedMessage(`${current.activeAdmin} (Session Host) is currently in Admin Settings — try again once they've left.`);
        setPanelAuthError(false);
        return;
      }
      try {
        await kvSet("adminSession", { activeAdmin: match.name, isLead: iAmLead, since: Date.now() });
      } catch (e) { /* if this fails, worst case is the kick-out feature doesn't engage this session — access itself still works */ }
    }

    panelCredsRef.current = { name: panelName, pin: panelPin };
    setPanelAuthed(true);
    setSignedInAdminName(match.name);
    setSignedInAdminMatch(match);
    setMaxAdminsInput(String(adminSettings.maxAdmins || MAX_ADMINS));
    setPanelAuthError(false);
    setSessionHostBlockedMessage("");
    setKickedOutMessage("");
  }

  useEffect(() => {
    // Only Master sessions participate in the kick-out poll — an MF-admin
    // never registers a shared adminSession, so they're never a target of
    // (or vulnerable to) this mechanism.
    if (!panelAuthed || iAmSessionHost || !iAmMaster) return;
    const interval = setInterval(async () => {
      const current = await readAdminSession();
      if (current && current.activeAdmin && current.activeAdmin.toLowerCase() !== signedInAdminName.toLowerCase()) {
        setKickedOutMessage(`You've been signed out — ${current.activeAdmin} (Session Host) entered Admin Settings. Any changes you'd already saved are unaffected; anything you were mid-edit on will need to be redone.`);
        setPanelAuthed(false);
        setSignedInAdminName("");
        setSignedInAdminMatch(null);
      }
    }, 4000);
    return () => clearInterval(interval);
  }, [panelAuthed, iAmSessionHost, iAmMaster, signedInAdminName]);


  async function handleChangePin() {
    setPinChangeSuccess(false);
    if (!/^\d{6}$/.test(newPin)) {
      setPinChangeError("PIN must be exactly 6 digits.");
      return;
    }
    if (newPin !== newPinConfirm) {
      setPinChangeError("PINs do not match.");
      return;
    }
    if (!(await commitAdminSettings(adminSettings, { [signedInAdminName.trim().toLowerCase()]: newPin }))) return;
    if (panelCredsRef.current) panelCredsRef.current = { ...panelCredsRef.current, pin: newPin };
    setPinChangeError("");
    setPinChangeSuccess(true);
    setNewPin(""); setNewPinConfirm("");
  }

  function startEditAdminPin(name) {
    setEditingAdminPinName(name);
    setEditAdminPinValue("");
    setEditAdminPinConfirm("");
    setEditAdminPinError("");
    setEditAdminPinSuccessName("");
  }

  async function handleSaveAdminPin() {
    if (!/^\d{6}$/.test(editAdminPinValue)) {
      setEditAdminPinError("PIN must be exactly 6 digits.");
      return;
    }
    if (editAdminPinValue !== editAdminPinConfirm) {
      setEditAdminPinError("PINs do not match.");
      return;
    }
    if (!(await commitAdminSettings(adminSettings, { [editingAdminPinName.trim().toLowerCase()]: editAdminPinValue }))) return;
    if (panelCredsRef.current && panelCredsRef.current.name.trim().toLowerCase() === editingAdminPinName.trim().toLowerCase()) panelCredsRef.current = { ...panelCredsRef.current, pin: editAdminPinValue };
    setEditAdminPinSuccessName(editingAdminPinName);
    setEditingAdminPinName(null);
    setEditAdminPinValue(""); setEditAdminPinConfirm(""); setEditAdminPinError("");
  }

  function startEditAdminCourses(name) {
    setEditingAdminCoursesName(name);
    const admin = adminSettings.admins.find(a => a.name === name);
    setEditAdminMfSelection((admin && admin.memberFederations) || []);
    setEditAdminCourseNumbers((admin && admin.assignedCourseNumbers) || []);
    setEditAdminCoordMfs((admin && admin.coordinatorMfs) || []);
    setEditAdminCoursesError("");
    setEditAdminCoursesSuccessName("");
  }

  async function handleSaveAdminCourses() {
    if (editAdminMfSelection.length === 0) {
      setEditAdminCoursesError("Select at least one Member Federation for this Course Admin.");
      return;
    }
    const editCoordMfs = editAdminCoordMfs.filter(k => editAdminMfSelection.includes(k));
    if (editAdminCourseNumbers.length === 0 && editCoordMfs.length === 0) {
      setEditAdminCoursesError("Select at least one course number (or give all-courses access in a federation) for this Course Admin.");
      return;
    }
    const currentMfs = (adminSettings.admins.find(a => a.name.trim().toLowerCase() === editingAdminCoursesName.trim().toLowerCase())?.memberFederations) || [];
    const newlyAddedMfs = editAdminMfSelection.filter(mf => !currentMfs.includes(mf));
    const fullMf = newlyAddedMfs.find(mf => mfSlotCount(adminSettings, mf, "course") >= mfSlotLimit(adminSettings, mf, "course"));
    if (fullMf) {
      const fullMfLabel = (MEMBER_FEDERATIONS.find(m => m.key === fullMf) || {}).label || fullMf;
      setEditAdminCoursesError(`${fullMfLabel} already has ${mfSlotLimit(adminSettings, fullMf, "course")} Course Admins — the maximum.`);
      return;
    }
    const updatedAdmins = adminSettings.admins.map(a =>
      a.name.trim().toLowerCase() === editingAdminCoursesName.trim().toLowerCase() ? { ...a, memberFederations: editAdminMfSelection, assignedCourseNumbers: editAdminCourseNumbers, coordinatorMfs: editCoordMfs } : a
    );
    if (!(await commitAdminSettings({ ...adminSettings, admins: updatedAdmins }))) return;
    setEditAdminCoursesSuccessName(editingAdminCoursesName);
    setEditingAdminCoursesName(null);
    setEditAdminMfSelection([]);
    setEditAdminCourseNumbers([]);
    setEditAdminCoordMfs([]);
    setEditAdminCoursesError("");
  }

  // Removing an admin — this is what actually enables "change who holds
  // MF Admin for an MF": remove the old one, then Add Admin the new one
  // with that Member Federation. A Master can remove anyone. A Lead can
  // only remove Course Admins belonging to their own MF (the same
  // "levels above" rule that governs who can add them). The very last
  // MA Admin can't be removed — that would permanently lock the app's
  // whole admin system with nobody able to add another.
  function canRemoveAdmin(targetName) {
    const target = adminSettings.admins.find(a => a.name.trim().toLowerCase() === targetName.trim().toLowerCase());
    if (!target) return { ok: false, reason: "Admin not found." };
    if (adminTier(target) === "master") {
      const masterCount = adminSettings.admins.filter(a => adminTier(a) === "master").length;
      if (masterCount <= 1) return { ok: false, reason: "This is the last Full Admin — add another Master before removing this one." };
    }
    if (iAmMaster) return { ok: true };
    // Same rule the server enforces: every federation the target belongs to must be one of the MF Admin's own.
    const tmfs = target.memberFederations || [];
    const withinOwnMfs = tmfs.length > 0 && tmfs.every(mf => (signedInAdminMatch.memberFederations || []).includes(mf));
    if (iAmLead && (target.role === "course" || target.role === "coordinator") && withinOwnMfs) {
      return { ok: true };
    }
    return { ok: false, reason: "You don't have permission to remove this admin." };
  }

  async function handleRemoveAdmin(targetName) {
    const check = canRemoveAdmin(targetName);
    if (!check.ok) {
      setRemoveAdminError(check.reason);
      return;
    }
    const remainingAdmins = adminSettings.admins.filter(a => a.name.trim().toLowerCase() !== targetName.trim().toLowerCase());
    const nextSettings = { ...adminSettings, admins: remainingAdmins };
    // If the removed admin was the Session Host, the exclusive-lock
    // reference needs to move to someone who still exists — the first
    // remaining Master, or cleared entirely if somehow none remain.
    if (adminSettings.sessionHostName && adminSettings.sessionHostName.trim().toLowerCase() === targetName.trim().toLowerCase()) {
      const fallbackMaster = remainingAdmins.find(a => adminTier(a) === "master");
      nextSettings.sessionHostName = fallbackMaster ? fallbackMaster.name : "";
    }
    if (!(await commitAdminSettings(nextSettings))) {
      // Show why right beside the confirmation, not only in the toast at the bottom of the screen.
      setRemoveAdminError(adminSaveErrorRef.current || "Could not remove that admin.");
      return;
    }
    setConfirmRemoveAdminName(null);
    setRemoveAdminError("");
  }

  async function editAlertEmail(name) {
    if (!iAmMaster) return;
    const cur = (adminSettings.admins.find(a => a.name === name) || {}).email || "";
    const v = window.prompt(`Alert email for ${name} (receives a warning if sign-in is locked after wrong PINs). Leave blank to remove.`, cur);
    if (v === null) return;
    const email = v.trim();
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { window.alert("That doesn't look like an email address."); return; }
    await commitAdminSettings({ ...adminSettings, admins: adminSettings.admins.map(a => { if (a.name !== name) return a; const { email: _drop, ...rest } = a; return email ? { ...rest, email } : rest; }) });
  }

  async function toggleFifaAccess(name) {
    if (!iAmMaster) return;
    await commitAdminSettings({ ...adminSettings, admins: adminSettings.admins.map(a => a.name === name ? { ...a, fifaMentoring: !a.fifaMentoring } : a) });
  }

  async function handleAddAdmin() {
    const iAmLead = adminTier(signedInAdminMatch) === "lead";
    if (!iAmMaster && !iAmLead) {
      setAddAdminError("Only a Full Admin or MF Admin (TD/CEM) can add admins.");
      return;
    }
    // A MF Admin's role picker is hidden entirely (they only ever add
    // Course Admins) — newAdminRole may still hold its "master" default
    // since they never got a control to change it, so the effective role
    // is forced here rather than trusting the raw state for their case.
    const effectiveRole = iAmLead ? (newAdminRole === "coordinator" ? "coordinator" : "course") : newAdminRole;
    const name = newAdminName.trim();
    if (adminSettings.admins.length >= maxAdmins) {
      setAddAdminError(`Only ${maxAdmins} admin${maxAdmins === 1 ? "" : "s"} allowed — a Full Admin can raise this limit in settings below.`);
      return;
    }
    if (!name) {
      setAddAdminError("Enter a name for the new admin.");
      return;
    }
    if (isAdminMatch(name)) {
      setAddAdminError("This person is already an admin.");
      return;
    }
    if (effectiveRole === "lead") {
      if (newAdminMfSelection.length === 0) {
        setAddAdminError("Select a Member Federation for this MF Admin (TD/CEM).");
        return;
      }
      const alreadyClaimed = newAdminMfSelection.filter(mf => mfSlotCount(adminSettings, mf, "lead") >= mfSlotLimit(adminSettings, mf, "lead"));
      if (alreadyClaimed.length > 0) {
        const labels = alreadyClaimed.map(k => (MEMBER_FEDERATIONS.find(m => m.key === k) || {}).label || k);
        setAddAdminError(`${labels.join(", ")} ${alreadyClaimed.length === 1 ? "has" : "have"} no free MF Admin (TD/CEM) slots — raise the slot count in Admin Slots first.`);
        return;
      }
    }
    if (effectiveRole === "coordinator") {
      if (newAdminMfSelection.length === 0) {
        setAddAdminError("Select a Member Federation for this MF Coordinator.");
        return;
      }
      if (iAmLead && !(signedInAdminMatch.memberFederations || []).includes(newAdminMfSelection[0])) {
        setAddAdminError("You can only add an MF Coordinator for your own Member Federation.");
        return;
      }
      const alreadyClaimed = newAdminMfSelection.filter(mf => mfSlotCount(adminSettings, mf, "coordinator") >= mfSlotLimit(adminSettings, mf, "coordinator"));
      if (alreadyClaimed.length > 0) {
        const labels = alreadyClaimed.map(k => (MEMBER_FEDERATIONS.find(m => m.key === k) || {}).label || k);
        setAddAdminError(`${labels.join(", ")} ${alreadyClaimed.length === 1 ? "has" : "have"} no free MF Coordinator slots — raise the slot count in Admin Slots first.`);
        return;
      }
    }
    if (effectiveRole === "course") {
      if (newAdminCourseMfSelection.length === 0) {
        setAddAdminError("Select at least one Member Federation this Course Admin belongs to.");
        return;
      }
      if (iAmLead && newAdminCourseMfSelection.some(mf => !(signedInAdminMatch.memberFederations || []).includes(mf))) {
        setAddAdminError("You can only add Course Admins for your own Member Federation.");
        return;
      }
      if (newAdminCourseNumbers.length === 0 && newAdminCoordMfs.filter(k => newAdminCourseMfSelection.includes(k)).length === 0) {
        setAddAdminError("Select at least one course number for this Course Admin.");
        return;
      }
      const fullMf = newAdminCourseMfSelection.find(mf => mfSlotCount(adminSettings, mf, "course") >= mfSlotLimit(adminSettings, mf, "course"));
      if (fullMf) {
        const fullMfLabel = (MEMBER_FEDERATIONS.find(m => m.key === fullMf) || {}).label || fullMf;
        setAddAdminError(`${fullMfLabel} already has ${mfSlotLimit(adminSettings, fullMf, "course")} Course Admins — the maximum. Remove one before adding another.`);
        return;
      }
    }
    let pinToUse;
    if (newAdminPinMode === "them") {
      if (!/^\d{6}$/.test(newAdminPinSelf)) {
        setAddAdminError("Ask them to enter a 6-digit PIN.");
        return;
      }
      if (newAdminPinSelf !== newAdminPinSelfConfirm) {
        setAddAdminError("Their PINs don't match — ask them to try again.");
        return;
      }
      pinToUse = newAdminPinSelf;
    } else {
      if (!/^\d{6}$/.test(newAdminPin)) {
        setAddAdminError("Enter a 6-digit PIN for the new admin.");
        return;
      }
      pinToUse = newAdminPin;
    }
    const newAdmin = effectiveRole === "lead"
      ? { name, role: "lead", memberFederations: newAdminMfSelection }
      : effectiveRole === "coordinator"
      ? { name, role: "coordinator", memberFederations: newAdminMfSelection }
      : effectiveRole === "course"
      ? { name, role: "course", memberFederations: newAdminCourseMfSelection, assignedCourseNumbers: newAdminCourseNumbers, coordinatorMfs: newAdminCoordMfs.filter(k => newAdminCourseMfSelection.includes(k)) }
      : effectiveRole === "fifa"
      ? { name, role: "fifa" }
      : { name, role: "master" };
    if (!(await commitAdminSettings({ ...adminSettings, admins: [...adminSettings.admins, newAdmin] }, { [name.trim().toLowerCase()]: pinToUse }))) return;
    setNewAdminName("");
    setNewAdminPin("");
    setNewAdminPinSelf("");
    setNewAdminPinSelfConfirm("");
    setNewAdminPinMode("me");
    setNewAdminRole("master");
    setNewAdminMfSelection([]);
    setNewAdminCourseMfSelection([]);
    setNewAdminCourseNumbers([]);
    setNewAdminCoordMfs([]);
    setAddAdminError("");
  }

  return (
    <div className="space-y-4">
      {adminSaveError && (
        <div role="alert" className="fixed bottom-4 left-1/2 -translate-x-1/2 z-50 max-w-md w-[calc(100%-2rem)] bg-red-600 text-white text-sm rounded-lg shadow-lg px-4 py-3 flex items-start gap-3">
          <span className="flex-1">{adminSaveError}</span>
          <button onClick={() => setAdminSaveError("")} className="font-semibold underline">Dismiss</button>
        </div>
      )}
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <h2 className="text-xl font-bold text-slate-900">Observation History</h2>
        {filtersActive && (
          <button onClick={clearAllFilters} className="text-sm font-semibold text-indigo-600 hover:text-indigo-700">Clear filters</button>
        )}
      </div>

      <div className="bg-white border border-slate-200 rounded-xl p-3 grid sm:grid-cols-2 lg:grid-cols-4 gap-2">
        <select value={coachId || ""} onChange={e => setCoachId(e.target.value || null)} className="border border-slate-300 rounded-lg px-3 py-2 text-sm bg-white">
          <option value="">All coaches</option>
          {[...coaches]
            .filter(c => observations.some(o => o.coachId === c.id))
            .sort((a, b) => a.name.localeCompare(b.name))
            .map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        <select value={cetFilter} onChange={e => setCetFilter(e.target.value)} className="border border-slate-300 rounded-lg px-3 py-2 text-sm bg-white">
          <option value="">All CETs</option>
          {[...educators]
            .filter(e => observations.some(o => (o.coachEducatorName || "").toLowerCase() === e.name.toLowerCase()))
            .sort((a, b) => a.name.localeCompare(b.name))
            .map(e => <option key={e.id} value={e.name}>{cetLabel(e.name)}</option>)}
        </select>
        <select value={courseNumberFilter} onChange={e => setCourseNumberFilter(e.target.value)} className="border border-slate-300 rounded-lg px-3 py-2 text-sm bg-white">
          <option value="">All course numbers</option>
          {courseNumberOptions.map(n => <option key={n} value={n}>#{n}</option>)}
        </select>
        <select value={courseTypeFilter} onChange={e => setCourseTypeFilter(e.target.value)} className="border border-slate-300 rounded-lg px-3 py-2 text-sm bg-white">
          <option value="">All course types</option>
          {courseTypeOptions.map(g => <option key={g} value={g}>{g}</option>)}
          {hasInformal && <option value="Informal">Informal</option>}
        </select>
        <select value={competenceFilter} onChange={e => setCompetenceFilter(e.target.value)} className="border border-slate-300 rounded-lg px-3 py-2 text-sm bg-white">
          <option value="">All outcomes</option>
          <option value="Highly Competent">Highly Competent</option>
          <option value="Competent">Competent</option>
          <option value="Not Yet Competent">Not Yet Competent</option>
          <option value="N/A">N/A</option>
        </select>
        <div className="flex items-center gap-1.5 sm:col-span-2">
          <input type="date" value={dateFromFilter} onChange={e => setDateFromFilter(e.target.value)} title="From date"
            className="w-full border border-slate-300 rounded-lg px-2 py-2 text-sm" />
          <span className="text-slate-500 text-sm shrink-0">to</span>
          <input type="date" value={dateToFilter} onChange={e => setDateToFilter(e.target.value)} title="To date"
            className="w-full border border-slate-300 rounded-lg px-2 py-2 text-sm" />
        </div>
        <div className="flex items-center gap-1.5 sm:col-span-2">
          <input type="number" min="0" max={MAX_TOTAL_SCORE} value={minScoreFilter} onChange={e => setMinScoreFilter(e.target.value)}
            placeholder="Min score" title="Minimum score" className="w-full border border-slate-300 rounded-lg px-2 py-2 text-sm" />
          <span className="text-slate-500 text-sm shrink-0">–</span>
          <input type="number" min="0" max={MAX_TOTAL_SCORE} value={maxScoreFilter} onChange={e => setMaxScoreFilter(e.target.value)}
            placeholder="Max score" title="Maximum score" className="w-full border border-slate-300 rounded-lg px-2 py-2 text-sm" />
        </div>
      </div>

      {kickedOutMessage && (
        <div className="bg-red-50 border border-red-300 rounded-lg p-3 flex items-start gap-2">
          <LogOut className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
          <p className="text-sm text-red-700 flex-1">{kickedOutMessage}</p>
          <button onClick={() => setKickedOutMessage("")} className="text-red-400 hover:text-red-600"><X className="w-4 h-4" /></button>
        </div>
      )}

      {showAdminPanel && (
        <div className="bg-slate-50 border border-slate-300 border-t-8 border-t-[#004890] rounded-lg p-5 mt-4 shadow-sm space-y-3">
          <div className="flex items-center justify-between">
            <p className="text-sm font-semibold text-slate-800 flex items-center gap-1.5"><Settings className="w-4 h-4" /> Admin Settings</p>
            <button onClick={resetAdminPanel} className="text-slate-500 hover:text-slate-600"><X className="w-4 h-4" /></button>
          </div>

          {!panelAuthed ? (
            <div className="space-y-2">
              <p className="text-xs text-slate-500">Enter an admin name and the current PIN to manage admin settings.</p>
              <div className="grid sm:grid-cols-2 gap-2">
                <input autoFocus value={panelName} onChange={e => { setPanelName(e.target.value); setPanelAuthError(false); setSessionHostBlockedMessage(""); }}
                  placeholder="Admin name" className={`border rounded-lg px-3 py-2 text-sm ${panelAuthError ? "border-red-400" : "border-slate-300"}`} />
                <input type="password" autoComplete="off" maxLength={64} value={panelPin}
                  onChange={e => { setPanelPin(e.target.value.replace(/\s/g, "").slice(0, 64)); setPanelAuthError(false); setSessionHostBlockedMessage(""); }}
                    onKeyDown={e => { if (e.key === "Enter") handleUnlockPanel(); }}
                  placeholder="Current PIN" className={`border rounded-lg px-3 py-2 text-sm text-center tracking-widest ${panelAuthError ? "border-red-400" : "border-slate-300"}`} />
              </div>
              {panelAuthError && (
                <p className="text-xs text-red-600">
                  {isLockedOut(adminLockouts, panelName)
                    ? `Too many incorrect attempts — locked for ${lockoutRemainingMinutes(adminLockouts, panelName)} more minute${lockoutRemainingMinutes(adminLockouts, panelName) === 1 ? "" : "s"}.`
                    : "Incorrect admin name or PIN."}
                </p>
              )}
              {sessionHostBlockedMessage && (
                <p className="text-xs text-red-600 flex items-center gap-1.5"><Lock className="w-3.5 h-3.5 shrink-0" /> {sessionHostBlockedMessage}</p>
              )}
              <button onClick={handleUnlockPanel} className="bg-slate-900 text-white px-4 py-2 rounded-lg text-sm font-semibold">Unlock</button>
            </div>
          ) : (
            <div className="space-y-4">
              <p className="text-xs text-emerald-600 font-medium flex items-center gap-1.5 flex-wrap">
                Signed in as Admin: {signedInAdminName}
                {iAmSessionHost && <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wide bg-amber-100 text-amber-800 px-1.5 py-0.5 rounded-full"><Lock className="w-2.5 h-2.5" /> Session Host</span>}
                {!iAmMaster && (
                  <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wide bg-indigo-100 text-indigo-800 px-1.5 py-0.5 rounded-full">
                    {(signedInAdminMatch.memberFederations || []).join(", ")} Admin
                  </span>
                )}
              </p>
              {iAmSessionHost && (
                <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                  As Session Host, no other admin can enter these settings while you're here — and if one was already in when you entered, they've just been signed out.
                </p>
              )}
              {!iAmMaster && (
                <p className="text-xs text-indigo-700 bg-indigo-50 border border-indigo-200 rounded-lg px-3 py-2">
                  {iAmLead
                    ? "You're an MF Admin (TD/CEM) — Clear History, Remove All CETs, Reopen Report, Merge Duplicate CETs, and PDF export below are scoped to your Member Federation(s) only. You can also add Course Admins and one MF Coordinator for your federation. Data export/import and Coach-related admin actions are Full Admin only."
                    : iAmCoordinator
                    ? "You're an MF Coordinator — Reopen Report, PDF export, RAPA assessor management, and the Bin below are scoped to your Member Federation only. Unlike an MF Admin (TD/CEM), you can't Clear History, Remove All CETs, Merge Duplicate CETs, or add/remove other admins."
                    : "You're a Course Admin — Reopen Report and PDF export below are scoped to your assigned course number(s) only. Clear History, Remove All CETs, Merge Duplicates, Data export/import, and Coach-related admin actions are not available at this level."}
                </p>
              )}

              <div>
                <p className="text-sm font-semibold text-slate-800 mb-1">Export Observation History</p>
                <p className="text-xs text-slate-500 mb-2">
                  {iAmMaster
                    ? "Downloads one HTML file with a Coaches Progress summary table for every coach, followed by every finished (submitted) observation report (including pitch maps). Open the downloaded file in a browser tab and use Print → Save as PDF."
                    : "Downloads one HTML file covering just your Member Federation's submitted observation reports (including pitch maps), plus a best-effort Coaches Progress summary for the same coaches. Open the downloaded file in a browser tab and use Print → Save as PDF."}
                </p>
                <button onClick={handleExportPdf}
                  disabled={observations.length === 0}
                  className="flex items-center gap-1.5 text-sm font-semibold text-slate-700 border border-slate-300 px-3 py-2 rounded-lg hover:bg-slate-100 disabled:opacity-40 disabled:hover:bg-white">
                  <FileText className="w-4 h-4" /> Export PDF
                </button>
              </div>

              {(iAmMaster || iAmLead) && (
              <div className="border-t border-slate-100 pt-3">
                <p className="text-sm font-semibold text-red-700 mb-1">Clear History</p>
                {(() => {
                  const clearScope = iAmMaster ? null : (signedInAdminMatch.memberFederations || []);
                  const clearableCount = clearScope
                    ? observations.filter(o => clearScope.includes(o.memberFederation)).length
                    : observations.length;
                  return (
                    <>
                      <p className="text-xs text-slate-500 mb-2">
                        {clearScope
                          ? `Permanently delete ${clearableCount} observation${clearableCount === 1 ? "" : "s"} for your Member Federation${clearScope.length === 1 ? "" : "s"} (${clearScope.join(", ")}). Other federations' history is untouched. This cannot be undone.`
                          : `Permanently delete all ${observations.length} observation${observations.length === 1 ? "" : "s"} for every Coach Educator using this app. This cannot be undone.`}
                      </p>
                      {!clearConfirmStep ? (
                        <button onClick={() => setClearConfirmStep(true)} disabled={clearableCount === 0}
                          className="flex items-center gap-1.5 text-sm font-semibold text-red-600 border border-red-200 px-3 py-2 rounded-lg hover:bg-red-50 disabled:opacity-40 disabled:hover:bg-white">
                          <Trash2 className="w-4 h-4" /> {clearScope ? "Clear My Federation's History" : "Clear All History"}
                        </button>
                      ) : (
                        <div className="bg-red-50 border border-red-200 rounded-lg p-2.5 flex items-center gap-2">
                          <AlertCircle className="w-4 h-4 text-red-600 shrink-0" />
                          <p className="text-xs text-red-700 flex-1">Are you sure? This deletes {clearableCount} observation{clearableCount === 1 ? "" : "s"} permanently.</p>
                          <button onClick={handleClearHistory} className="text-xs font-semibold text-red-700 hover:text-red-800 whitespace-nowrap">Confirm Delete</button>
                          <button onClick={() => setClearConfirmStep(false)} className="text-xs text-slate-500 hover:text-slate-700 whitespace-nowrap">Cancel</button>
                        </div>
                      )}
                    </>
                  );
                })()}
              </div>
              )}

              {(iAmMaster || iAmLead) && <ActivityLogSection creds={panelCredsRef.current} />}

              {(iAmMaster || iAmLead || iAmCoordinator) && (
                <div className="border-t border-slate-100 pt-3">
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <p className="text-sm font-semibold text-slate-800">Bin</p>
                    {!binOpen && (
                      <button onClick={handleOpenBin} className="text-xs font-semibold text-indigo-600 hover:text-indigo-700">Open Bin</button>
                    )}
                  </div>
                  <p className="text-xs text-slate-500 mb-2">Deleted coaches, CETs, observations, and completed tasks records — from individual deletes, bulk removals, Clear History, and merged duplicates — sit here for {BIN_RETENTION_DAYS} days before being permanently removed, and can be restored any time before then.</p>
                  {binOpen && (
                    binLoading ? (
                      <p className="text-xs text-slate-500 flex items-center gap-1.5"><Loader2 className="w-3.5 h-3.5 animate-spin" /> Loading Bin...</p>
                    ) : !binItems ? null : (
                      <div className="space-y-3">
                        {BIN_TABLES.filter(bt => !bt.masterOnly || iAmMaster).map(bt => {
                          const items = (binItems[bt.table] || []).filter(item => binItemInScope(bt.table, item));
                          if (items.length === 0) return null;
                          return (
                            <div key={bt.table}>
                              <p className="text-xs font-bold uppercase tracking-wide text-slate-500 mb-1">{bt.label} ({items.length})</p>
                              <div className="space-y-1.5">
                                {items.map(item => {
                                  const key = `${bt.table}:${item.id}`;
                                  const remaining = daysRemaining(item.deletedAt);
                                  return (
                                    <div key={key} className="flex items-center justify-between gap-2 bg-slate-50 rounded-lg px-3 py-2">
                                      <div className="min-w-0">
                                        <p className="text-sm text-slate-700 truncate">{bt.nameOf(item)}</p>
                                        <p className="text-xs text-slate-500">Deleted {new Date(item.deletedAt).toLocaleDateString("en-GB")} · {remaining} day{remaining === 1 ? "" : "s"} left</p>
                                      </div>
                                      <button onClick={() => handleRestore(bt.table, item)} disabled={restoringKey === key}
                                        className="text-xs font-semibold text-indigo-600 hover:text-indigo-700 whitespace-nowrap disabled:text-slate-300">
                                        {restoringKey === key ? "Restoring..." : "Restore"}
                                      </button>
                                    </div>
                                  );
                                })}
                              </div>
                            </div>
                          );
                        })}
                        {BIN_TABLES.filter(bt => !bt.masterOnly || iAmMaster).every(bt => (binItems[bt.table] || []).filter(item => binItemInScope(bt.table, item)).length === 0) && (
                          <p className="text-xs text-slate-500">Nothing in the Bin{!iAmMaster ? " for your Member Federation(s)" : ""} right now.</p>
                        )}
                      </div>
                    )
                  )}
                </div>
              )}

              <ComplianceReminders educators={educators} />
              <div className="border-t border-slate-100 pt-3">
                <p className="text-sm font-semibold text-slate-800 mb-1">Admins</p>
                <p className="text-xs text-slate-500 mb-2">
                  Maximum {maxAdmins} admin{maxAdmins === 1 ? "" : "s"}, each with their own individual PIN. Full Admins and FIFA CEs always have FIFA CE access; other admins only when switched on.
                  {" "}Session Host: <strong>{adminSettings.sessionHostName || "—"}</strong>.
                </p>
                <div className="flex flex-wrap gap-2 mb-2">
                  {sortAdminsByMf(adminSettings.admins).map((a, i, arr) => (
                    <Fragment key={a.name}>
                    {(i === 0 || adminGroupKey(arr[i - 1]) !== adminGroupKey(a)) && (() => {
                      const g = adminGroupKey(a);
                      const mf = MEMBER_FEDERATIONS.find(m => m.key === g);
                      const label = g === "master" ? "Full Admins" : g === "fifa" ? "FIFA CEs" : g === "FA" ? "FA · multiple MFs" : (mf ? mf.key : "No federation");
                      const color = mf ? mf.color : "#475569";
                      return (
                        <div className="w-full mt-1">
                          {mf ? (
                            <button type="button" onClick={() => setMfSummaryKey(mfSummaryKey === mf.key ? null : mf.key)} aria-expanded={mfSummaryKey === mf.key}
                              title="Show course summary for this federation"
                              className="inline-block text-[11px] font-bold px-2.5 py-0.5 rounded-full text-white hover:opacity-90" style={{ background: color }}>
                              {label} {mfSummaryKey === mf.key ? "▾" : "▸"}
                            </button>
                          ) : (
                            <span className="inline-block text-[11px] font-bold px-2.5 py-0.5 rounded-full text-white" style={{ background: color }}>{label}</span>
                          )}
                          {mf && mfSummaryKey === mf.key && <MfSummaryPanel mfKey={mf.key} completedTasks={completedTasks} coaches={coaches} />}
                        </div>
                      );
                    })()}
                    <span className="text-xs font-medium px-2.5 py-1 rounded-full bg-slate-100 text-slate-700 flex items-center gap-1.5">
                      {a.name}
                      {isSessionHost(adminSettings, a.name) && <Lock className="w-3 h-3 text-amber-600" />}
                      {a.role === "lead"
                        ? <span className="text-[10px] font-bold" style={{ color: ROLE_STYLE.lead.c }}>{ROLE_STYLE.lead.sym} MF Admin (TD/CEM): {(a.memberFederations || []).join(", ")}</span>
                        : a.role === "coordinator"
                        ? <span className="text-[10px] font-bold" style={{ color: ROLE_STYLE.coordinator.c }}>{ROLE_STYLE.coordinator.sym} MF Coordinator: {(a.memberFederations || []).join(", ")}</span>
                        : a.role === "course"
                        ? <><span className="text-[10px] font-bold" style={{ color: ROLE_STYLE.course.c }}>{ROLE_STYLE.course.sym} Course Admin: {(a.memberFederations || []).join(", ")}{(() => {
                          const all = a.assignedCourseNumbers || [];
                          const open = all.filter(n => !isClosedCourse(n));
                          return open.length > 0 ? ` (#${open.join(", #")})` : (all.length > 0 ? " (no open courses)" : "");
                        })()}{coordinatorMfsOf(a).length > 0 ? ` · all courses: ${coordinatorMfsOf(a).join(", ")}` : ""}</span>
                        {(() => {
                          const closed = (a.assignedCourseNumbers || []).filter(isClosedCourse);
                          if (closed.length === 0) return null;
                          const shown = showClosedFor.has(a.name);
                          return (
                            <>
                              <button type="button" onClick={() => setShowClosedFor(prev => { const nx = new Set(prev); shown ? nx.delete(a.name) : nx.add(a.name); return nx; })}
                                className="text-[10px] font-semibold text-slate-500 hover:text-slate-700 underline decoration-dotted">
                                {shown ? "hide closed" : `+${closed.length} closed`}
                              </button>
                              {shown && <span className="text-[10px] text-slate-400 line-through">#{closed.join(", #")}</span>}
                            </>
                          );
                        })()}
                        </>
                        : a.role === "fifa"
                        ? <span className="text-[10px] font-bold" style={{ color: ROLE_STYLE.fifa.c }}>{ROLE_STYLE.fifa.sym} FIFA CE (FIFA CE only)</span>
                        : <span className="text-[10px] font-bold" style={{ color: ROLE_STYLE.master.c }}>{ROLE_STYLE.master.sym} Full Admin</span>}
                      {iAmMaster && (
                        <button onClick={() => editAlertEmail(a.name)}
                          title="Email address that receives lockout warnings"
                          className="text-[10px] font-bold text-slate-600 hover:text-slate-900 ml-1">
                          Alert email: {a.email ? a.email : "not set"}
                        </button>
                      )}
                      {iAmMaster && a.role !== "master" && a.role !== "fifa" && (
                        <button onClick={() => toggleFifaAccess(a.name)}
                          title="Lets this admin open the FIFA CE tab as well as their CODA access"
                          className="text-[10px] font-bold text-sky-700 hover:text-sky-900 ml-1">
                          FIFA: {a.fifaMentoring ? "on" : "off"}
                        </button>
                      )}
                      {iAmMaster && (
                        <button onClick={() => editingAdminPinName === a.name ? setEditingAdminPinName(null) : startEditAdminPin(a.name)}
                          className="text-[10px] font-bold text-indigo-600 hover:text-indigo-800 ml-1">
                          Edit PIN
                        </button>
                      )}
                      {a.role === "course" && (iAmMaster || ((iAmLead || iAmCoordinator) && (a.memberFederations || []).some(mf => (signedInAdminMatch.memberFederations || []).includes(mf)))) && (
                        <button onClick={() => editingAdminCoursesName === a.name ? setEditingAdminCoursesName(null) : startEditAdminCourses(a.name)}
                          className="text-[10px] font-bold text-violet-600 hover:text-violet-800 ml-1">
                          Edit Courses
                        </button>
                      )}
                      {canRemoveAdmin(a.name).ok && (
                        <button onClick={() => { setConfirmRemoveAdminName(a.name); setRemoveAdminError(""); }}
                          className="text-[10px] font-bold text-red-600 hover:text-red-800 ml-0.5">
                          Remove
                        </button>
                      )}
                    </span>
                    </Fragment>
                  ))}
                </div>
                {confirmRemoveAdminName && (
                  <div ref={removeConfirmRef} className="rounded-lg border border-red-200 bg-red-50 p-3 mb-3 flex items-center gap-2">
                    <p className="text-xs text-red-700 flex-1">Remove {confirmRemoveAdminName} as an admin? Their PIN and admin access are gone — everything else they've done in CODA stays.</p>
                    <button onClick={() => handleRemoveAdmin(confirmRemoveAdminName)} className="text-xs font-semibold text-red-700 hover:text-red-800 whitespace-nowrap">Confirm Remove</button>
                    <button onClick={() => setConfirmRemoveAdminName(null)} className="text-xs text-slate-500 hover:text-slate-700 whitespace-nowrap">Cancel</button>
                  </div>
                )}
                {removeAdminError && <p className="text-xs text-red-600 mb-2">{removeAdminError}</p>}
                {editAdminPinSuccessName && (
                  <p className="text-xs text-emerald-600 mb-2">PIN updated for {editAdminPinSuccessName}.</p>
                )}
                {editingAdminPinName && (
                  <div className="rounded-lg border border-indigo-200 bg-indigo-50 p-3 mb-3 space-y-2">
                    <p className="text-xs font-semibold text-indigo-800">Set a new PIN for {editingAdminPinName}</p>
                    <div className="grid sm:grid-cols-2 gap-2">
                      <input type="password" inputMode="numeric" maxLength={6} value={editAdminPinValue}
                        onChange={e => { setEditAdminPinValue(e.target.value.replace(/\D/g, "").slice(0, 6)); setEditAdminPinError(""); }}
                        placeholder="New PIN" className="border border-indigo-300 rounded-lg px-3 py-2 text-sm text-center tracking-widest bg-white" />
                      <input type="password" inputMode="numeric" maxLength={6} value={editAdminPinConfirm}
                        onChange={e => { setEditAdminPinConfirm(e.target.value.replace(/\D/g, "").slice(0, 6)); setEditAdminPinError(""); }}
                          onKeyDown={e => { if (e.key === "Enter") handleSaveAdminPin(); }}
                        placeholder="Confirm PIN" className="border border-indigo-300 rounded-lg px-3 py-2 text-sm text-center tracking-widest bg-white" />
                    </div>
                    <div className="flex gap-2">
                      <button onClick={handleSaveAdminPin} className="text-xs font-semibold text-indigo-600 hover:text-indigo-700">Save PIN</button>
                      <button onClick={() => setEditingAdminPinName(null)} className="text-xs text-slate-500 hover:text-slate-700">Cancel</button>
                    </div>
                    {editAdminPinError && <p className="text-xs text-red-600">{editAdminPinError}</p>}
                  </div>
                )}
                {editAdminCoursesSuccessName && (
                  <p className="text-xs text-emerald-600 mb-2">Courses updated for {editAdminCoursesSuccessName}.</p>
                )}
                {editingAdminCoursesName && (
                  <div className="rounded-lg border border-violet-200 bg-violet-50 p-3 mb-3 space-y-2">
                    <p className="text-xs font-semibold text-violet-800">Federations &amp; courses for {editingAdminCoursesName}</p>
                    <div>
                      <p className="text-[11px] font-medium text-violet-700 mb-1">Member Federation(s)</p>
                      <div className="flex gap-1.5 flex-wrap">
                        {(iAmLead ? MEMBER_FEDERATIONS.filter(mf => (signedInAdminMatch.memberFederations || []).includes(mf.key)) : MEMBER_FEDERATIONS).map(mf => (
                          <button key={mf.key} type="button"
                            onClick={() => setEditAdminMfSelection(prev => {
                              if (prev.includes(mf.key)) {
                                const numbersForThisMf = new Set(courseNumbersForMf(mf.key));
                                setEditAdminCourseNumbers(nums => nums.filter(n => !numbersForThisMf.has(n)));
                                return prev.filter(k => k !== mf.key);
                              }
                              return [...prev, mf.key];
                            })}
                            className={`text-xs font-medium px-2.5 py-1 rounded-full border transition-colors ${
                              editAdminMfSelection.includes(mf.key) ? "bg-violet-50 text-violet-700 border-violet-200" : "bg-white text-slate-500 border-slate-200"
                            }`}>
                            {mf.label}
                          </button>
                        ))}
                      </div>
                    </div>
                    {editAdminMfSelection.map(mfKey => {
                      const mfLabel = (MEMBER_FEDERATIONS.find(m => m.key === mfKey) || {}).label || mfKey;
                      const options = courseNumbersForMf(mfKey);
                      return (
                        <div key={mfKey}>
                          <p className="text-[11px] font-medium text-violet-700 mb-1">{mfLabel} — permission level</p>
                          <div className="flex gap-1.5 flex-wrap mb-1.5">
                            {[[false, "Course Admin (selected courses only)"], [true, "MF Coordinator (all courses in this federation)"]].map(([isCoord, label]) => (
                              <button key={String(isCoord)} type="button"
                                onClick={() => setEditAdminCoordMfs(prev => isCoord ? (prev.includes(mfKey) ? prev : [...prev, mfKey]) : prev.filter(k => k !== mfKey))}
                                className={`text-[11px] font-medium px-2.5 py-1 rounded-full border transition-colors ${
                                  editAdminCoordMfs.includes(mfKey) === isCoord ? "bg-violet-600 text-white border-violet-600" : "bg-white text-slate-500 border-slate-200"
                                }`}>
                                {label}
                              </button>
                            ))}
                          </div>
                          {editAdminCoordMfs.includes(mfKey) ? (
                            <p className="text-xs text-slate-500">Can view and manage every course in {mfLabel} (Reopen Report, Export PDF, Progress Tracking), not just specific numbers. No Clear History, Remove CETs or Merge Duplicates.</p>
                          ) : <>
                          <p className="text-[11px] font-medium text-violet-700 mb-1">{mfLabel} course number(s)</p>
                          {options.length === 0 ? (
                            <p className="text-xs text-slate-500">No courses tagged to this federation yet in Coaches Progress.</p>
                          ) : (
                            <div className="flex gap-1.5 flex-wrap">
                              {options.filter(num => !isClosedCourse(num) || showClosedOptions).map(num => (
                                <button key={num} type="button" onClick={() => setEditAdminCourseNumbers(prev => prev.includes(num) ? prev.filter(n => n !== num) : [...prev, num])}
                                  className={`text-xs font-medium px-2.5 py-1 rounded-full border transition-colors ${
                                    editAdminCourseNumbers.includes(num) ? "bg-violet-50 text-violet-700 border-violet-200" : "bg-white text-slate-500 border-slate-200"
                                  }`}>
                                  #{num}{isClosedCourse(num) ? " (closed)" : ""}
                                </button>
                              ))}
                              {options.some(isClosedCourse) && (
                                <button type="button" onClick={() => setShowClosedOptions(v => !v)} className="text-[11px] font-semibold text-slate-500 hover:text-slate-700 underline decoration-dotted px-1">
                                  {showClosedOptions ? "hide closed courses" : `show ${options.filter(isClosedCourse).length} closed`}
                                </button>
                              )}
                            </div>
                          )}
                          </>}
                        </div>
                      );
                    })}
                    <div className="flex gap-2">
                      <button onClick={handleSaveAdminCourses} className="text-xs font-semibold text-violet-600 hover:text-violet-700">Save</button>
                      <button onClick={() => { setEditingAdminCoursesName(null); setEditAdminMfSelection([]); setEditAdminCourseNumbers([]); setEditAdminCoordMfs([]); setEditAdminCoursesError(""); }} className="text-xs text-slate-500 hover:text-slate-700">Cancel</button>
                    </div>
                    {editAdminCoursesError && <p className="text-xs text-red-600">{editAdminCoursesError}</p>}
                  </div>
                )}
                {!canManageAdmins ? (
                  <p className="text-xs text-slate-500">Only a Full Admin or MF Admin (TD/CEM) can add or manage admins.</p>
                ) : adminSettings.admins.length < maxAdmins ? (
                  <div className="space-y-2">
                    {(() => {
                      const typed = newAdminName.trim();
                      const typedLc = typed.toLowerCase();
                      const adminNames = new Set(adminSettings.admins.map(x => (x.name || "").trim().toLowerCase()));
                      const cetMatches = (educators || [])
                        .filter(c => c && c.name && !adminNames.has(c.name.trim().toLowerCase()) && (!typedLc || c.name.toLowerCase().includes(typedLc)))
                        .sort((x, y) => x.name.localeCompare(y.name))
                        .slice(0, 8);
                      const exactCet = (educators || []).some(c => (c.name || "").trim().toLowerCase() === typedLc);
                      const showNew = typed && !exactCet && !adminNames.has(typedLc);
                      return (
                        <div className="relative">
                          <input value={newAdminName}
                            onChange={e => { setNewAdminName(e.target.value); setAddAdminError(""); setAdminPickerOpen(true); }}
                            onFocus={() => setAdminPickerOpen(true)}
                            onBlur={() => setTimeout(() => setAdminPickerOpen(false), 150)}
                            placeholder="Search CETs, or type a new name" className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm" />
                          {adminPickerOpen && (cetMatches.length > 0 || showNew) && (
                            <div className="absolute z-20 left-0 right-0 mt-1 bg-white border border-slate-200 rounded-lg shadow-lg max-h-56 overflow-y-auto">
                              {cetMatches.map(c => (
                                <button key={c.id || c.name} type="button" onMouseDown={e => e.preventDefault()}
                                  onClick={() => { setNewAdminName(c.name); setAddAdminError(""); setAdminPickerOpen(false); }}
                                  className="w-full text-left px-3 py-2 text-sm text-slate-700 hover:bg-slate-50 flex items-center justify-between">
                                  <span>{c.name}</span><span className="text-[10px] font-semibold text-slate-400">CET</span>
                                </button>
                              ))}
                              {showNew && (
                                <button type="button" onMouseDown={e => e.preventDefault()} onClick={() => setAdminPickerOpen(false)}
                                  className="w-full text-left px-3 py-2 text-sm text-sky-700 hover:bg-sky-50 border-t border-slate-100">
                                  + Add "{typed}" as a new person (not a CET)
                                </button>
                              )}
                            </div>
                          )}
                          {typed && !exactCet && !adminNames.has(typedLc) && !adminPickerOpen && (
                            <p className="text-[11px] text-slate-400 mt-1">Not a current CET, so they'll be added as an admin only.</p>
                          )}
                        </div>
                      );
                    })()}
                    {iAmMaster && (
                      <div className="flex gap-2 flex-wrap">
                        <button onClick={() => { setNewAdminRole("master"); setNewAdminMfSelection([]); setAddAdminError(""); }} type="button"
                          {...roleBtnProps("master", newAdminRole === "master", false)}>
                          
                          {ROLE_STYLE.master.sym} Full Admin{newAdminRole === "master" ? " \u2713" : ""}
                        </button>
                        <button onClick={() => { setNewAdminRole("lead"); setAddAdminError(""); }} type="button"
                          {...roleBtnProps("lead", newAdminRole === "lead", false)}>
                          
                          {ROLE_STYLE.lead.sym} MF Admin (TD/CEM){newAdminRole === "lead" ? " \u2713" : ""}
                        </button>
                        <button onClick={() => { setNewAdminRole("coordinator"); setAddAdminError(""); }} type="button"
                          {...roleBtnProps("coordinator", newAdminRole === "coordinator", false)}>
                          
                          {ROLE_STYLE.coordinator.sym} MF Coordinator{newAdminRole === "coordinator" ? " \u2713" : ""}
                        </button>
                        <button onClick={() => { setNewAdminRole("course"); setAddAdminError(""); }} type="button"
                          {...roleBtnProps("course", newAdminRole === "course", false)}>
                          
                          {ROLE_STYLE.course.sym} Course Admin{newAdminRole === "course" ? " \u2713" : ""}
                        </button>
                        <button onClick={() => { setNewAdminRole("fifa"); setNewAdminMfSelection([]); setAddAdminError(""); }} type="button"
                          title="Can only open the FIFA CE tab. No access to CODA courses, coaches or observations."
                          {...roleBtnProps("fifa", newAdminRole === "fifa", false)}>
                          {ROLE_STYLE.fifa.sym} FIFA CE{newAdminRole === "fifa" ? " \u2713" : ""}
                        </button>
                      </div>
                    )}
                    {iAmLead && (() => {
                      const myMfKey = (signedInAdminMatch.memberFederations || [])[0];
                      const coordinatorTaken = !!myMfKey && mfSlotCount(adminSettings, myMfKey, "coordinator") >= mfSlotLimit(adminSettings, myMfKey, "coordinator");
                      return (
                        <div className="space-y-1.5">
                          <p className="text-xs text-slate-500">As an MF Admin (TD/CEM), you can add Course Admins for your own Member Federation, and one MF Coordinator.</p>
                          <div className="flex gap-2">
                            <button onClick={() => { setNewAdminRole("course"); setAddAdminError(""); }} type="button"
                              {...roleBtnProps("course", formEffectiveRole === "course", false)}>
                              {ROLE_STYLE.course.sym} Course Admin{formEffectiveRole === "course" ? " \u2713" : ""}
                            </button>
                            <button onClick={() => { if (!coordinatorTaken) { setNewAdminRole("coordinator"); setNewAdminMfSelection(myMfKey ? [myMfKey] : []); setAddAdminError(""); } }} type="button" disabled={coordinatorTaken}
                              {...roleBtnProps("coordinator", formEffectiveRole === "coordinator", coordinatorTaken)}>
                              {ROLE_STYLE.coordinator.sym} MF Coordinator{coordinatorTaken ? " (slots full)" : formEffectiveRole === "coordinator" ? " \u2713" : ""}
                            </button>
                          </div>
                        </div>
                      );
                    })()}
                    {formEffectiveRole === "lead" && iAmMaster && (() => {
                      const claimedMfs = new Set(MEMBER_FEDERATIONS.filter(m => mfSlotCount(adminSettings, m.key, "lead") >= mfSlotLimit(adminSettings, m.key, "lead")).map(m => m.key));
                      return (
                        <div>
                          <p className="text-xs font-medium text-slate-500 mb-1">Member Federation — MF Admin (TD/CEM) slots per federation are set in Admin Slots</p>
                          <div className="flex gap-1.5 flex-wrap">
                            {MEMBER_FEDERATIONS.map(mf => {
                              const taken = claimedMfs.has(mf.key);
                              return (
                                <button key={mf.key} type="button" disabled={taken}
                                  onClick={() => setNewAdminMfSelection([mf.key])}
                                  className={`text-xs font-medium px-2.5 py-1 rounded-full border transition-colors ${
                                    taken ? "bg-slate-50 text-slate-300 border-slate-100 cursor-not-allowed"
                                    : newAdminMfSelection.includes(mf.key) ? "bg-indigo-50 text-indigo-700 border-indigo-200" : "bg-white text-slate-500 border-slate-200"
                                  }`}>
                                  {mf.label}{taken ? " (full)" : ""}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      );
                    })()}
                    {formEffectiveRole === "coordinator" && iAmMaster && (() => {
                      const claimedMfs = new Set(MEMBER_FEDERATIONS.filter(m => mfSlotCount(adminSettings, m.key, "coordinator") >= mfSlotLimit(adminSettings, m.key, "coordinator")).map(m => m.key));
                      return (
                        <div>
                          <p className="text-xs font-medium text-slate-500 mb-1">Member Federation — MF Coordinator slots per federation are set in Admin Slots</p>
                          <p className="text-xs text-slate-500 mb-1">Can view and manage things for their federation (Reopen Report, Export PDF, RAPA assessors, Bin) but not Clear History, Remove All CETs, or Merge Duplicate CETs.</p>
                          <div className="flex gap-1.5 flex-wrap">
                            {MEMBER_FEDERATIONS.map(mf => {
                              const taken = claimedMfs.has(mf.key);
                              return (
                                <button key={mf.key} type="button" disabled={taken}
                                  onClick={() => setNewAdminMfSelection([mf.key])}
                                  className={`text-xs font-medium px-2.5 py-1 rounded-full border transition-colors ${
                                    taken ? "bg-slate-50 text-slate-300 border-slate-100 cursor-not-allowed"
                                    : newAdminMfSelection.includes(mf.key) ? "bg-indigo-50 text-indigo-700 border-indigo-200" : "bg-white text-slate-500 border-slate-200"
                                  }`}>
                                  {mf.label}{taken ? " (full)" : ""}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      );
                    })()}
                    {formEffectiveRole === "coordinator" && iAmLead && (
                      <p className="text-xs text-slate-500">
                        This MF Coordinator will be scoped to {(MEMBER_FEDERATIONS.find(m => m.key === (signedInAdminMatch.memberFederations || [])[0]) || {}).label || "your Member Federation"} — the same one you're MF Admin (TD/CEM) for.
                      </p>
                    )}
                    {formEffectiveRole === "course" && (
                      <div className="space-y-2">
                        <div>
                          <p className="text-xs font-medium text-slate-500 mb-1">Member Federation(s)</p>
                          <div className="flex gap-1.5 flex-wrap">
                            {(iAmLead ? MEMBER_FEDERATIONS.filter(mf => (signedInAdminMatch.memberFederations || []).includes(mf.key)) : MEMBER_FEDERATIONS).map(mf => (
                              <button key={mf.key} type="button"
                                onClick={() => setNewAdminCourseMfSelection(prev => {
                                  if (prev.includes(mf.key)) {
                                    const numbersForThisMf = new Set(courseNumbersForMf(mf.key));
                                    setNewAdminCourseNumbers(nums => nums.filter(n => !numbersForThisMf.has(n)));
                                    return prev.filter(k => k !== mf.key);
                                  }
                                  return [...prev, mf.key];
                                })}
                                className={`text-xs font-medium px-2.5 py-1 rounded-full border transition-colors ${
                                  newAdminCourseMfSelection.includes(mf.key) ? "bg-indigo-50 text-indigo-700 border-indigo-200" : "bg-white text-slate-500 border-slate-200"
                                }`}>
                                {mf.label}
                              </button>
                            ))}
                          </div>
                        </div>
                        {newAdminCourseMfSelection.map(mfKey => {
                          const mfLabel = (MEMBER_FEDERATIONS.find(m => m.key === mfKey) || {}).label || mfKey;
                          const options = courseNumbersForMf(mfKey);
                          return (
                            <div key={mfKey}>
                              <p className="text-xs font-medium text-slate-500 mb-1">{mfLabel} — permission level</p>
                              <div className="flex gap-1.5 flex-wrap mb-1.5">
                                {[[false, "Course Admin (selected courses only)"], [true, "MF Coordinator (all courses in this federation)"]].map(([isCoord, label]) => (
                                  <button key={String(isCoord)} type="button"
                                    onClick={() => setNewAdminCoordMfs(prev => isCoord ? (prev.includes(mfKey) ? prev : [...prev, mfKey]) : prev.filter(k => k !== mfKey))}
                                    className={`text-[11px] font-medium px-2.5 py-1 rounded-full border transition-colors ${
                                      newAdminCoordMfs.includes(mfKey) === isCoord ? "bg-indigo-600 text-white border-indigo-600" : "bg-white text-slate-500 border-slate-200"
                                    }`}>
                                    {label}
                                  </button>
                                ))}
                              </div>
                              {newAdminCoordMfs.includes(mfKey) ? (
                                <p className="text-xs text-slate-500">Can view and manage every course in {mfLabel}, not just specific numbers. No Clear History, Remove CETs or Merge Duplicates.</p>
                              ) : <>
                              <p className="text-xs font-medium text-slate-500 mb-1">
                                {mfLabel} course number(s) — {adminSettings.admins.filter(a => a.role === "course" && (a.memberFederations || []).includes(mfKey)).length}/{mfSlotLimit(adminSettings, mfKey, "course")} Course Admins already set for this federation
                              </p>
                              {options.length === 0 ? (
                                <p className="text-xs text-slate-500">No courses tagged to this federation yet in Coaches Progress.</p>
                              ) : (
                                <div className="flex gap-1.5 flex-wrap">
                                  {options.map(num => (
                                    <button key={num} type="button" onClick={() => setNewAdminCourseNumbers(prev => prev.includes(num) ? prev.filter(n => n !== num) : [...prev, num])}
                                      className={`text-xs font-medium px-2.5 py-1 rounded-full border transition-colors ${
                                        newAdminCourseNumbers.includes(num) ? "bg-indigo-50 text-indigo-700 border-indigo-200" : "bg-white text-slate-500 border-slate-200"
                                      }`}>
                                      #{num}
                                    </button>
                                  ))}
                                </div>
                              )}
                              </>}
                            </div>
                          );
                        })}
                      </div>
                    )}
                    <div className="flex gap-2">
                      <button onClick={() => { setNewAdminPinMode("me"); setAddAdminError(""); }} type="button"
                        className={`flex-1 text-xs font-semibold px-3 py-2 rounded-lg border transition-colors ${newAdminPinMode === "me" ? "border-slate-900 bg-slate-50 text-slate-800" : "border-slate-200 text-slate-500"}`}>
                        I'll set their PIN
                      </button>
                      <button onClick={() => { setNewAdminPinMode("them"); setAddAdminError(""); }} type="button"
                        className={`flex-1 text-xs font-semibold px-3 py-2 rounded-lg border transition-colors ${newAdminPinMode === "them" ? "border-slate-900 bg-slate-50 text-slate-800" : "border-slate-200 text-slate-500"}`}>
                        Let them set it now
                      </button>
                    </div>
                    {newAdminPinMode === "me" ? (
                      <div className="grid sm:grid-cols-2 gap-2">
                        <input type="password" inputMode="numeric" maxLength={6} value={newAdminPin}
                          onChange={e => { setNewAdminPin(e.target.value.replace(/\D/g, "").slice(0, 6)); setAddAdminError(""); }}
                            onKeyDown={e => { if (e.key === "Enter") handleAddAdmin(); }}
                          placeholder="Their 6-digit PIN" className="border border-slate-300 rounded-lg px-3 py-2 text-sm text-center tracking-widest" />
                        <button onClick={handleAddAdmin} className="text-sm font-semibold text-indigo-600 hover:text-indigo-700 whitespace-nowrap">Add Admin</button>
                      </div>
                    ) : (
                      <div className="space-y-2">
                        <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                          Hand the device to {newAdminName.trim() || "the new admin"} — have them enter their own 6-digit PIN below without you looking, then tap Add Admin.
                        </p>
                        <div className="grid sm:grid-cols-2 gap-2">
                          <input type="password" inputMode="numeric" maxLength={6} value={newAdminPinSelf}
                            onChange={e => { setNewAdminPinSelf(e.target.value.replace(/\D/g, "").slice(0, 6)); setAddAdminError(""); }}
                            placeholder="New PIN" className="border border-slate-300 rounded-lg px-3 py-2 text-sm text-center tracking-widest" />
                          <input type="password" inputMode="numeric" maxLength={6} value={newAdminPinSelfConfirm}
                            onChange={e => { setNewAdminPinSelfConfirm(e.target.value.replace(/\D/g, "").slice(0, 6)); setAddAdminError(""); }}
                              onKeyDown={e => { if (e.key === "Enter") handleAddAdmin(); }}
                            placeholder="Confirm PIN" className="border border-slate-300 rounded-lg px-3 py-2 text-sm text-center tracking-widest" />
                        </div>
                        <button onClick={handleAddAdmin} className="text-sm font-semibold text-indigo-600 hover:text-indigo-700 whitespace-nowrap">Add Admin</button>
                      </div>
                    )}
                  </div>
                ) : (
                  <p className="text-xs text-slate-500">Admin slots full.</p>
                )}
                {addAdminError && <p className="text-xs text-red-600 mt-1">{addAdminError}</p>}
              </div>

              <div className="border-t border-slate-100 pt-3">
                <p className="text-sm font-semibold text-slate-800 mb-1">Change Your PIN</p>
                <p className="text-xs text-slate-500 mb-2">Updates the PIN for {signedInAdminName} only — each admin keeps their own separate PIN.</p>
                <div className="grid sm:grid-cols-2 gap-2 mb-2">
                  <input type="password" inputMode="numeric" maxLength={6} value={newPin}
                    onChange={e => { setNewPin(e.target.value.replace(/\D/g, "").slice(0, 6)); setPinChangeError(""); setPinChangeSuccess(false); }}
                    placeholder="New PIN" className="border border-slate-300 rounded-lg px-3 py-2 text-sm text-center tracking-widest" />
                  <input type="password" inputMode="numeric" maxLength={6} value={newPinConfirm}
                    onChange={e => { setNewPinConfirm(e.target.value.replace(/\D/g, "").slice(0, 6)); setPinChangeError(""); setPinChangeSuccess(false); }}
                      onKeyDown={e => { if (e.key === "Enter") handleChangePin(); }}
                    placeholder="Confirm new PIN" className="border border-slate-300 rounded-lg px-3 py-2 text-sm text-center tracking-widest" />
                </div>
                <button onClick={handleChangePin} className="text-sm font-semibold text-indigo-600 hover:text-indigo-700">Update PIN</button>
                {pinChangeError && <p className="text-xs text-red-600 mt-1">{pinChangeError}</p>}
                {pinChangeSuccess && <p className="text-xs text-emerald-600 mt-1">PIN updated.</p>}
              </div>

              {iAmSessionHost && (
                <div className="border-t border-slate-100 pt-3">
                  <p className="text-sm font-semibold text-slate-800 mb-1 flex items-center gap-1.5"><Lock className="w-3.5 h-3.5 text-amber-600" /> Session Host (current: {adminSettings.sessionHostName})</p>
                  <p className="text-xs text-slate-500 mb-2">Only the current Session Host can hand this role to another admin already on file.</p>
                  <div className="flex items-center gap-2 mb-1">
                    <input value={sessionHostNameInput} onChange={e => { setSessionHostNameInput(e.target.value); setSessionHostError(""); setSessionHostSuccess(false); }}
                      placeholder="Admin name to make Session Host" className="flex-1 border border-slate-300 rounded-lg px-3 py-2 text-sm" />
                    <button onClick={handleSetSessionHost} className="text-sm font-semibold text-indigo-600 hover:text-indigo-700 whitespace-nowrap">Set Session Host</button>
                  </div>
                  {sessionHostError && <p className="text-xs text-red-600 mt-1">{sessionHostError}</p>}
                  {sessionHostSuccess && <p className="text-xs text-emerald-600 mt-1">Session Host updated.</p>}
                </div>
              )}

              {iAmMaster && (
                <div className="border-t border-slate-100 pt-3">
                  <p className="text-sm font-semibold text-slate-800 mb-1">Admin Slots (Full Admin only)</p>
                  <p className="text-xs text-slate-500 mb-2">Set how many admin slots this app allows in total (currently {maxAdmins}).</p>
                  <div className="flex items-center gap-2 mb-1">
                    <input type="number" min="1" value={maxAdminsInput}
                      onChange={e => { setMaxAdminsInput(e.target.value); setMaxAdminsError(""); setMaxAdminsSuccess(false); }}
                      className="w-24 border border-slate-300 rounded-lg px-3 py-2 text-sm text-center" />
                    <button onClick={handleSaveMaxAdmins} className="text-sm font-semibold text-indigo-600 hover:text-indigo-700">Save Limit</button>
                  </div>
                  {maxAdminsError && <p className="text-xs text-red-600 mt-1">{maxAdminsError}</p>}
                  {maxAdminsSuccess && <p className="text-xs text-emerald-600 mt-1">Admin limit updated.</p>}
                </div>
              )}

              {(iAmMaster || iAmLead || iAmCoordinator) && (() => {
                const tier = adminTier(signedInAdminMatch);
                const editableRoles = slotRolesEditableBy(tier);
                const myMfs = signedInAdminMatch.memberFederations || [];
                const visibleMfs = iAmMaster ? MEMBER_FEDERATIONS : MEMBER_FEDERATIONS.filter(m => myMfs.includes(m.key));
                const shownRoles = editableRoles;
                return (
                  <div className="border-t border-slate-100 pt-3">
                    <p className="text-sm font-semibold text-slate-800 mb-1">Slots per Member Federation</p>
                    <p className="text-xs text-slate-500 mb-2">
                      {iAmMaster ? "As Full Admin you can change every slot count."
                        : iAmLead ? "As MF Admin (TD/CEM) you can change MF Coordinator and Course Admin slots for your federation."
                        : "As MF Coordinator you can change Course Admin slots for your federation."}
                      {" "}The total admin slots limit above still applies.
                    </p>
                    <div className="space-y-2">
                      {visibleMfs.map(mf => (
                        <div key={mf.key} className="rounded-lg border border-slate-200 p-2.5">
                          <p className="text-xs font-semibold text-slate-700 mb-1.5">{mf.label}</p>
                          <div className="flex flex-wrap gap-3 items-end">
                            {shownRoles.map(role => {
                              const canEdit = editableRoles.includes(role) && (iAmMaster || myMfs.includes(mf.key));
                              const used = mfSlotCount(adminSettings, mf.key, role);
                              const limit = mfSlotLimit(adminSettings, mf.key, role);
                              const key = `${mf.key}:${role}`;
                              return (
                                <div key={role}>
                                  <p className="text-[10px] font-semibold uppercase tracking-wide mb-0.5" style={{ color: ROLE_STYLE[role].c }}>{ROLE_STYLE[role].sym} {SLOT_ROLE_LABELS[role]}</p>
                                  {canEdit ? (
                                    <div className="flex items-center gap-1.5">
                                      <input type="number" min="1" value={slotEdits[key] ?? String(limit)}
                                        onChange={e => { setSlotEdits(prev => ({ ...prev, [key]: e.target.value })); setSlotMessage({ mf: "", error: "", ok: false }); }}
                                        className="w-16 border border-slate-300 rounded-lg px-2 py-1 text-sm text-center" />
                                      <span className="text-xs text-slate-400">{used} used</span>
                                    </div>
                                  ) : (
                                    <p className="text-sm text-slate-500">{used}/{limit} used</p>
                                  )}
                                </div>
                              );
                            })}
                            {shownRoles.some(r => editableRoles.includes(r) && slotEdits[`${mf.key}:${r}`] !== undefined) && (
                              <button onClick={() => handleSaveMfSlots(mf.key)} className="text-sm font-semibold text-indigo-600 hover:text-indigo-700">Save</button>
                            )}
                          </div>
                          {slotMessage.mf === mf.key && slotMessage.error && <p className="text-xs text-red-600 mt-1">{slotMessage.error}</p>}
                          {slotMessage.mf === mf.key && slotMessage.ok && <p className="text-xs text-emerald-600 mt-1">Slots updated.</p>}
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })()}

              {iAmMaster && (
                <div className="border-t border-slate-100 pt-3">
                  <p className="text-sm font-semibold text-slate-800 mb-1">Full PIN Reset (Full Admin only)</p>
                  <p className="text-xs text-slate-500 mb-2">Sets this same PIN for every admin on the list at once — use if a PIN's been forgotten or you want to start fresh.</p>
                  <div className="grid sm:grid-cols-2 gap-2 mb-2">
                    <input type="password" inputMode="numeric" maxLength={6} value={resetAllPin}
                      onChange={e => { setResetAllPin(e.target.value.replace(/\D/g, "").slice(0, 6)); setResetAllError(""); setResetAllSuccess(false); }}
                      placeholder="New PIN for everyone" className="border border-slate-300 rounded-lg px-3 py-2 text-sm text-center tracking-widest" />
                    <input type="password" inputMode="numeric" maxLength={6} value={resetAllPinConfirm}
                      onChange={e => { setResetAllPinConfirm(e.target.value.replace(/\D/g, "").slice(0, 6)); setResetAllError(""); setResetAllSuccess(false); }}
                        onKeyDown={e => { if (e.key === "Enter") handleFullPinReset(); }}
                      placeholder="Confirm new PIN" className="border border-slate-300 rounded-lg px-3 py-2 text-sm text-center tracking-widest" />
                  </div>
                  <button onClick={handleFullPinReset} className="text-sm font-semibold text-red-600 hover:text-red-700">Reset All Admin PINs</button>
                  {resetAllError && <p className="text-xs text-red-600 mt-1">{resetAllError}</p>}
                  {resetAllSuccess && <p className="text-xs text-emerald-600 mt-1">All admin PINs have been reset.</p>}
                </div>
              )}

              {iAmMaster && (
                <div className="border-t border-slate-100 pt-3 grid sm:grid-cols-2 gap-3">
                  <DataExportTool />
                  <DataImportTool />
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {filtered.length === 0 ? (
        <div className="bg-white rounded-xl border border-slate-200 p-8 text-center text-slate-500 text-sm">
          {filtersActive ? "No observations match these filters." : "No observations found."}
        </div>
      ) : (
        <div className="space-y-4">
          {(() => {
            function renderObsRow(o) {
              const total = totalForObs(o);
              const oSessionNumber = (o.courseNumber && o.coachId) ? computeSessionNumber(observations, o.coachId, o.courseNumber, o.id, o.date) : null;
              return (
                <div key={o.id} className="bg-white rounded-xl border border-slate-200 p-4 hover:border-slate-400 transition-colors">
                  <div onClick={() => onView(o.id)} className="flex items-center justify-between cursor-pointer">
                    <div className="flex items-center gap-3">
                      <div className="w-10 h-10 rounded-full bg-slate-100 flex items-center justify-center">
                        <Calendar className="w-4 h-4 text-slate-500" />
                      </div>
                      <div>
                        <p className="text-sm font-semibold text-slate-800">{o.coachName}{o.sharedSessionId && o.sharedWithName && <span className="ml-2 text-[10px] font-semibold text-indigo-700 bg-indigo-50 border border-indigo-200 px-1.5 py-0.5 rounded align-middle">Joint with {o.sharedWithName}</span>}</p>
                        <p className="text-xs text-slate-500">
                          {o.sessionType === "formal" ? `Formal · ${o.formalCourseName || "Course"}${o.courseNumber ? ` (#${o.courseNumber})` : ""}` : "Informal"} · {new Date(o.date).toLocaleDateString("en-GB")} · <CetName name={o.coachEducatorName} />
                          {oSessionNumber ? ` · Session ${oSessionNumber}` : ""}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      {o.assessmentOutcome && (
                        <span className={`text-xs font-medium px-2 py-0.5 rounded-full ${
                          o.assessmentOutcome === "Competent" ? "bg-emerald-100 text-emerald-700"
                          : o.assessmentOutcome === "Not Yet Competent" ? "bg-red-100 text-red-700"
                          : "bg-slate-100 text-slate-500"
                        }`}>{o.assessmentOutcome}</span>
                      )}
                      {total !== null && <span className="text-xs font-medium text-slate-500">{total}/{MAX_TOTAL_SCORE}</span>}
                      <ChevronRight className="w-4 h-4 text-slate-300" />
                      {onDeleteObservation && (
                        <button onClick={(e) => { e.stopPropagation(); setConfirmDeleteObsId(o.id); }}
                          className="text-slate-300 hover:text-red-600 p-1 rounded-md hover:bg-red-50">
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                  {confirmDeleteObsId === o.id && (
                    <div className="mt-3 flex items-center gap-2 bg-red-50 border border-red-200 rounded-lg p-2.5">
                      <p className="text-xs text-red-700 flex-1">
                        Delete this observation for {o.coachName}? Any linked Coaches Progress record will revert to no record for this item (unless another observation still covers it).
                      </p>
                      <button onClick={(e) => { e.stopPropagation(); onDeleteObservation(o.id); setConfirmDeleteObsId(null); }}
                        className="text-xs font-semibold text-red-700 hover:text-red-800 whitespace-nowrap">Delete</button>
                      <button onClick={(e) => { e.stopPropagation(); setConfirmDeleteObsId(null); }}
                        className="text-xs text-slate-500 hover:text-slate-700 whitespace-nowrap">Cancel</button>
                    </div>
                  )}
                </div>
              );
            }

            // Grouped under a Course Number heading, coaches alphabetical
            // within each — observations without a course number (informal
            // sessions, workshops, foundation courses) fall into their own
            // section at the end, also alphabetical.
            const byCourseNumber = {};
            const noCourseNumber = [];
            filtered.forEach(o => {
              const num = (o.courseNumber || "").trim();
              if (num) {
                if (!byCourseNumber[num]) byCourseNumber[num] = { courseNumber: num, courseTitle: o.formalCourseName || "", records: [] };
                byCourseNumber[num].records.push(o);
              } else {
                noCourseNumber.push(o);
              }
            });
            const courseGroups = Object.values(byCourseNumber).sort(courseNumericSort);
            const alphaSort = (a, b) => (a.coachName || "").localeCompare(b.coachName || "");

            return (
              <>
                {courseGroups.map(g => {
                  const isExpanded = expandedHistoryCourses.has(g.courseNumber);
                  return (
                    <div key={g.courseNumber}>
                      <button onClick={() => setExpandedHistoryCourses(prev => {
                          const next = new Set(prev);
                          if (next.has(g.courseNumber)) next.delete(g.courseNumber); else next.add(g.courseNumber);
                          return next;
                        })} type="button"
                        className="w-full flex items-center gap-2 text-left bg-slate-100 hover:bg-slate-200 transition-colors rounded-lg px-3 py-2 mb-2">
                        <ChevronRight className={`w-3.5 h-3.5 text-slate-500 transition-transform shrink-0 ${isExpanded ? "rotate-90" : ""}`} />
                        <p className="text-xs font-bold uppercase tracking-wide text-slate-500 flex-1">#{g.courseNumber} — {g.courseTitle || "Course"}</p>
                        <span className="text-xs text-slate-500">{g.records.length}</span>
                      </button>
                      {isExpanded && (
                        <div className="space-y-2 mb-2">
                          {[...g.records].sort(alphaSort).map(o => renderObsRow(o))}
                        </div>
                      )}
                    </div>
                  );
                })}
                {noCourseNumber.length > 0 && (
                  <div>
                    {courseGroups.length > 0 && (() => {
                      const isExpanded = expandedHistoryCourses.has("__none__");
                      return (
                        <button onClick={() => setExpandedHistoryCourses(prev => {
                            const next = new Set(prev);
                            if (next.has("__none__")) next.delete("__none__"); else next.add("__none__");
                            return next;
                          })} type="button"
                          className="w-full flex items-center gap-2 text-left bg-slate-100 hover:bg-slate-200 transition-colors rounded-lg px-3 py-2 mb-2">
                          <ChevronRight className={`w-3.5 h-3.5 text-slate-500 transition-transform shrink-0 ${isExpanded ? "rotate-90" : ""}`} />
                          <p className="text-xs font-bold uppercase tracking-wide text-slate-500 flex-1">No Course Number / Name</p>
                          <span className="text-xs text-slate-500">{noCourseNumber.length}</span>
                        </button>
                      );
                    })()}
                    {(courseGroups.length === 0 || expandedHistoryCourses.has("__none__")) && (
                      <div className="space-y-2">
                        {[...noCourseNumber].sort(alphaSort).map(o => renderObsRow(o))}
                      </div>
                    )}
                  </div>
                )}
              </>
            );
          })()}
        </div>
      )}
    </div>
  );
}
