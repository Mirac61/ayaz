import { quoteArg } from "./projectTasks";

// The sections of an infrastructure file that can run on their own: Makefile targets and Compose services.
export interface Runnable {
  line: number; // 1-based
  name: string;
  cmd: string;
}

const base = (path: string) => path.slice(path.lastIndexOf("/") + 1);
const COMPOSE = /^(docker-)?compose(\..+)?\.ya?ml$/;

// shortcut: Makefile targets as makeTargets reads them (first name of a rule, no pattern rules); .PHONY lines are skipped. Upgrade with includes.
function makeRunnables(path: string, text: string): Runnable[] {
  const out: Runnable[] = [];
  const dir = path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
  const seen = new Set<string>();
  text.split("\n").forEach((l, i) => {
    const m = /^([\w][\w.-]*)(?:\s+[\w][\w.-]*)*\s*:(?![=:])/.exec(l);
    if (m && !seen.has(m[1])) {
      seen.add(m[1]);
      out.push({ line: i + 1, name: m[1], cmd: `make${dir ? ` -C ${quoteArg(dir)}` : ""} -f ${quoteArg(base(path))} ${m[1]}` });
    }
  });
  return out;
}

// The keys two or more spaces in under the top-level "services:". shortcut: block style only, upgrade when flow maps show up.
function composeRunnables(path: string, text: string): Runnable[] {
  const out: Runnable[] = [];
  let inServices = false;
  let indent = 0;
  text.split("\n").forEach((l, i) => {
    // a comment in column 0 does not end the block
    if (/^[^\s#]/.test(l)) {
      inServices = /^services:\s*(#.*)?$/.test(l);
      indent = 0;
      return;
    }
    const m = inServices ? /^( +)([\w][\w.-]*):\s*(#.*)?$/.exec(l) : null;
    if (m && (!indent || m[1].length === indent)) {
      indent = m[1].length;
      out.push({ line: i + 1, name: m[2], cmd: `docker compose -f ${quoteArg(path)} up ${m[2]}` });
    }
  });
  return out;
}

export function runnables(path: string, text: string): Runnable[] {
  const name = base(path);
  if (/^(GNU)?[Mm]akefile$/.test(name)) {
    return makeRunnables(path, text);
  }
  return COMPOSE.test(name) ? composeRunnables(path, text) : [];
}
