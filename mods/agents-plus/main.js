// SPDX-License-Identifier: Apache-2.0
// Modified for Herdr Plus from Herdr Desktop v0.1.16 (see NOTICE).

// Agents in priority, space, or project tree views.

import { View, div, image, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { agents, terminals, panes, focused, spaces, run, theme, shared, setShared, setAgentOrder, openOverlay, closeOverlay, props, layout, layoutOptions } from "herdr";
import { projectAgents, projectGroups, projectRows } from "./project-tree.js";

function find(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = find(child, id);
    if (found) return found;
  }
  return null;
}

// The sidebar's rail goes by its width, not a flag: dragging its edge narrows it too.
const narrow = () => (find(layout(), "sidebar")?.size?.px ?? Infinity) < 160;
const RAIL_CELL = 42;

function expandSidebar() {
  const width = shared(JSON.stringify(["sidebar.width", shared("layout")]));
  run("layout.resize", { id: "sidebar", px: typeof width === "number" && width >= 160 ? width : 268 });
}

// Drops what an agent puts before its title: a status glyph or spinner and the separator
// after it ("✦  Working", "⠋ - Thinking"), and Codex's blinking "[ ! ] " / "[ . ] " mark.
// Stops at an opening bracket or quote, so a title that starts with one ("[web] login") keeps it.
const clean = (s) => (s ?? "").replace(/^[^\p{L}\p{N}\p{Ps}\p{Pi}]+/u, "").replace(/^\[ [!.] \] /, "").trim();

function leadPanes(all) {
  const leads = new Map();
  for (const p of all) {
    if (!p.terminal) continue;
    const current = leads.get(p.tab);
    // First agent, else first focused terminal, else first terminal in the tab.
    if (!current || (!current.program?.agent && (p.program?.agent || (!current.focused && p.focused)))) leads.set(p.tab, p);
  }
  return leads;
}

function title(tab, l) {
  const prog = l?.program?.name;
  const live = clean(l?.title);
  // clean() would strip a path's leading ~ or /: test the title with only its status glyph gone.
  const path = /^[~/]|^[A-Za-z]:\\/.test((l?.title ?? "").replace(/^[^\p{L}\p{N}~/]+/u, ""));
  const telling = live && live !== (l?.terminal ?? l?.address) && live !== prog && !path && !live.includes("@") && live.toLowerCase() !== l?.program?.key;
  return (tab.name === prog || !tab.named) && telling ? live : tab.name;
}
const RANK = { blocked: 4, done: 3, working: 2, idle: 1 };
const rank = status => RANK[status] ?? 0;
// A peek-only helper's result belongs to its parent; a kept agent has its own status.
const kidStatus = (k, listed) => listed.get(k.address)
  ?? (k.status === "error" ? "blocked" : k.status === "done" ? "idle" : k.status);
const SORTS = [
  { id: "priority", label: "Priority", icon: "clock" },
  { id: "grouped", label: "Grouped by space", icon: "layers" },
  { id: "project", label: "Grouped by project", icon: "git-branch" },
];
const SORT_KEY = "herdr-plus.agents.sort";
const sortOf = () => {
  const id = shared(SORT_KEY) ?? shared("agents.sort");
  return SORTS.find(s => s.id === id) ?? SORTS[0];
};
const SECTION = { 4: "Needs you", 3: "Done", 2: "Working", 1: "Idle" };
const SECTION_STATUS = { 4: "blocked", 3: "done", 2: "working", 1: "idle" };

// Keep explicit show and fold choices separate from the active layout's default.
function helperChoices() {
  try {
    const value = JSON.parse(localStorage.getItem("helpers.folded") ?? "{}");
    return value && typeof value === "object" && !Array.isArray(value) ? value : {};
  } catch { return {}; }
}

function duration(ms) {
  const m = Math.floor(ms / 60000);
  if (m < 1) return "<1m";
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h}h` : `${Math.floor(h / 24)}d`;
}

// The agent's icon from the app's program table: a one-color glyph or a picture.
function icon(p, size, color) {
  if (!p?.icon) return null;
  return p.tint ? svg(p.icon).size(size).flex_none().text_color(color) : image(p.icon).w(size).h(size).flex_none();
}

export default class Agents extends View {
  init(_props, cx) {
    if (props()?.sortMenu) return;
    this.folded = new Set();
    this.idleOpen = localStorage.getItem("idle.open") === "true";
    try { this.foldedProjects = new Set(JSON.parse(localStorage.getItem("project-folds") ?? "[]")); }
    catch { this.foldedProjects = new Set(); }
    // Fallback ages for agents whose core does not report a transition time.
    try { this.changed = JSON.parse(localStorage.getItem("changed") ?? "{}"); } catch { this.changed = {}; }
    if (!this.changed || typeof this.changed !== "object" || Array.isArray(this.changed)) this.changed = {};
    try { this.pendingPins = JSON.parse(localStorage.getItem("pins") ?? "[]"); } catch { this.pendingPins = []; }
    if (!Array.isArray(this.pendingPins)) this.pendingPins = [];
    if (!this.pendingPins.length) localStorage.removeItem("pins");
    this.migratingPins = new Set();
    cx.timer.every(30000, (cx) => cx.notify());
  }

  // Stamps agents whose state changed. Done and idle count as one: looking at a
  // finished agent turns done into idle, and looking isn't the agent doing anything.
  track(list, now) {
    let dirty = false;
    for (const a of list) {
      if (a.since != null) continue;
      const s = a.status === "done" ? "idle" : a.status;
      if (this.changed[a.address]?.s === s) continue;
      this.changed[a.address] = { s, at: now };
      dirty = true;
    }
    if (!dirty) return;
    // Gone and old: the list alone is empty right after a start.
    const listed = new Set(list.map((a) => a.address));
    for (const [k, c] of Object.entries(this.changed)) if (!listed.has(k) && now - c.at > 30 * 86400000) delete this.changed[k];
    localStorage.setItem("changed", JSON.stringify(this.changed));
  }

  // Keep offline pins until their terminal returns, and keep each pending until
  // core echoes the label so a failed write doesn't erase the old pin.
  migratePins(all) {
    const listed = new Map(all.filter((t) => t.state === "live").map((t) => [t.address, t]));
    const pending = this.pendingPins.filter((address) => {
      const terminal = listed.get(address);
      if (!terminal) return true;
      if (terminal.labels?.["herdr.pinned"]) return false;
      if (!this.migratingPins.has(address)) {
        this.migratingPins.add(address);
        run("terminal.pin", { terminal: address, pinned: true });
      }
      return true;
    });
    if (pending.length === this.pendingPins.length) return;
    this.pendingPins = pending;
    if (pending.length) localStorage.setItem("pins", JSON.stringify(pending));
    else localStorage.removeItem("pins");
  }

  since(a) {
    return a.since ?? this.changed[a.address]?.at ?? 0;
  }

  sortMenu(t) {
    const on = sortOf().id;
    return v_flex()
      .w_full()
      .p(5)
      .bg(t.popover)
      .text_size(12.8)
      .child(div().px(8).pt(4).pb(6).text_size(11).text_color(t.dim).child("Sort agents"))
      .children(SORTS.map((s) => h_flex()
        .id(`sort-${s.id}`)
        .h(31)
        .px(8)
        .gap(9)
        .rounded(7)
        .items_center()
        .text_color(t.foreground)
        .hover((el) => el.bg(t.hover))
        .on_click(() => {
          setShared(SORT_KEY, s.id);
          closeOverlay(props().overlay);
        })
        .child(svg(`mods/workspace-chrome/${s.icon}.svg`).size(14).flex_none().text_color(t.muted))
        .child(div().flex_1().child(s.label))
        .when(s.id === on, (el) => el.child(svg("mods/workspace-chrome/check.svg").size(14).flex_none().text_color(t.foreground)))));
  }

  peek(addr) {
    run("terminal.peek", { terminal: addr });
  }

  // Live sub-agents of 'addr', depth first, each with the tree lines in front of it.
  tree(families, addr, lead = []) {
    const kids = families.get(addr);
    if (!kids) return [];
    return kids.flatMap(({ terminal, status }, i) => {
      const last = i === kids.length - 1;
      const row = { terminal, status, lines: [...lead, last ? "└" : "├"] };
      return families.has(terminal.address)
        ? [row, ...this.tree(families, terminal.address, [...lead, last ? "" : "│"])]
        : [row];
    });
  }

  subRow(t, parent, { terminal: k, status, lines }, shown, listed, compact) {
    const pic = icon(k.program, 14, t.foreground);
    const on = k.address === shown;
    return h_flex()
      .id(`sub-${parent}-${k.address}`)
      .pl(28).pr(8)
      .rounded(7).h(26).flex_none().items_center().text_size(12.5)
      .when(on, el => el.bg(t.selected))
      .hover(s => s.bg(t.hover)).cursor_pointer()
      .on_click(() => run(listed.has(k.address) ? "pane.focus" : "terminal.peek", { terminal: k.address }))
      .children(lines.map(l => div().self_start().mt(-4).w(9).h(17).mr(4).flex_none()
        .when(Boolean(l), el => el.border_l(1.5).border_color(t.input))
        .when(l === "└" || l === "├", el => el.border_b(1.5).rounded_bl(6))))
      .when(Boolean(pic), el => el.child(div().mr(8).child(pic)))
      .child(div().flex_1().min_w(0).truncate().text_color(on ? t.foreground : t.muted).child(k.name || k.template || k.program?.name || k.address))
      .child(this.status(t, { status }, compact));
  }

  // compact: a ! for blocked where a header already says "Needs you".
  status(t, a, compact = false, size = 14) {
    const color = t[a.status] ?? t.dim;
    if (a.status === "working") return svg("mods/workspace-chrome/spinner.svg").size(size - 2).mx(1).flex_none().text_color(t.working).spin(900);
    if (a.status === "blocked" && compact) return div().size(size).flex_none().rounded(4).bg(t.blocked + "26").text_size(size * 0.75).font_bold().text_color(t.blocked).flex().items_center().justify_center().child("!");
    if (a.status === "blocked") return div().flex_none().px(6).h(18).rounded(5).bg(t.blocked + "26").text_size(10.5).font_semibold().text_color(t.blocked).flex().items_center().child("Needs you");
    // Idle: a ring; done: a dot.
    if (a.status === "idle") return div().size(size / 2).mx(3).flex_none().rounded(4).border(1.5).border_color(t.idle ?? t.dim);
    return div().size(size / 2).mx(3).flex_none().rounded(4).bg(a.status === "done" ? color : t.dim + "00");
  }

  railRow(a, i, label, t) {
    const name = label && !/^\d+$/.test(label) ? label : a.program?.name;
    return h_flex().w_full().flex_none().justify_center().child(h_flex()
      .id(`ag-${a.address}`)
      .w(RAIL_CELL)
      .h(26)
      .rounded(6)
      .items_center()
      .when(a.focused, el => el.bg(t.selected).font_semibold())
      .hover(s => s.bg(t.hover))
      .cursor_pointer()
      .tooltip([a.space_name, name, SECTION[RANK[a.status]]].filter(Boolean).join(" · ") || a.address)
      .on_click(() => run("pane.focus", { pane: a.pane }))
      .child(h_flex().w(12).flex_none().justify_center().text_color(t.dim)
        .when(a.pinned, el => el.child(svg("mods/workspace-chrome/pin.svg").size(9))))
      .child(div().flex_1().min_w(0).text_center().whitespace_nowrap().text_size(i < 99 ? 12 : 9)
        .text_color(a.focused ? t.foreground : t.muted).child(String(i + 1)))
      .child(h_flex().w(12).flex_none().items_center().justify_center().child(this.status(t, a, true, 12))));
  }

  render(cx) {
    const t = theme();
    if (props()?.sortMenu) return this.sortMenu(t);
    const collapsed = narrow();
    const sort = sortOf();
    const byPriority = sort.id === "priority";
    const byProject = sort.id === "project" && !collapsed;
    const spaceList = spaces();
    let list = agents();
    const count = list.length;
    const needs = byPriority ? 0 : list.filter(a => a.status === "blocked").length;
    const all = terminals();
    this.migratePins(all);
    const focus = focused();
    const shown = focus?.shown ?? focus?.agent ?? focus?.terminal;
    // The project tree gives helpers their own rows; don't also nest them under agents.
    if (byProject) list = projectAgents(list, all, shown);
    const now = Date.now();
    this.track(list, now);
    // A kept sub-agent (one with a pane) is in agents() too: where a tree shows
    // it, it gets no row of its own, unless it's pinned.
    const listed = !byProject && (!collapsed || byPriority) ? new Map(list.map(a => [a.address, a.status])) : null;
    const families = new Map();
    if (listed) {
      for (const terminal of all) {
        if (!terminal.parent || terminal.state !== "live") continue;
        const kid = { terminal, status: kidStatus(terminal, listed) };
        const siblings = families.get(terminal.parent);
        if (siblings) siblings.push(kid);
        else families.set(terminal.parent, [kid]);
      }
    }
    if (!byProject && !collapsed) {
      const nested = new Set();
      const visit = address => {
        const kids = families.get(address);
        if (!kids) return;
        for (const { terminal } of kids) {
          if (nested.has(terminal.address)) continue;
          nested.add(terminal.address);
          visit(terminal.address);
        }
      };
      for (const a of list) visit(a.address);
      list = list.filter(a => a.pinned || !nested.has(a.address));
    }
    const tabCounts = new Map();
    for (const a of list) tabCounts.set(a.tab, (tabCounts.get(a.tab) ?? 0) + 1);
    const ranks = new Map();
    const helperRank = address => {
      const cached = ranks.get(address);
      if (cached !== undefined) return cached;
      const kids = families.get(address);
      if (!kids) return 0;
      let top = 0;
      for (const { terminal, status } of kids) {
        top = Math.max(top, rank(status === "done" ? "idle" : status), helperRank(terminal.address));
        if (top === RANK.blocked) break;
      }
      ranks.set(address, top);
      return top;
    };
    const rankOf = a => Math.max(rank(a.status), helperRank(a.address));
    if (byPriority) list.sort((x, y) => rankOf(y) - rankOf(x) || this.since(y) - this.since(x) || y.seq - x.seq);
    const pinned = list.filter((a) => a.pinned);
    const rest = list.filter((a) => !a.pinned);
    list = [...pinned, ...rest];
    const projects = byProject ? projectGroups(spaceList, shared("herdr-plus.worktree-parents") ?? [], list) : null;
    setAgentOrder(projects
      ? projects.flatMap(g => g.spaces.flatMap(s => s.agents.filter(a => a.pane).map(a => a.address)))
      : list.map(a => a.address));

    const choices = !byProject && !collapsed ? helperChoices() : null;
    const foldByDefault = choices && layoutOptions().helpers === "folded";
    const withKids = (a) => {
      const subs = this.tree(families, a.address);
      const forced = subs.some(s => s.status === "blocked");
      const folded = (choices[a.address] ?? foldByDefault) && !forced;
      const r = row(a, 8, subs, folded, forced);
      return folded ? [r] : [r, ...subs.map(s => this.subRow(t, a.address, s, shown, listed, byPriority))];
    };

    // A row reads "space \u00b7 detail": the detail is a tab someone named or the
    // agent's own title, never an automatic tab number unless two rows would
    // otherwise read the same.
    // Read the pane snapshot once: every host read copies the whole list into JS.
    const leads = leadPanes(panes());
    const tabs = new Map(spaceList.flatMap(s => s.tabs).map(tab => [tab.id, tab]));
    const labels = new Map(list.map(a => {
      const tab = tabs.get(a.tab);
      const many = tabCounts.get(a.tab) > 1;
      return [a.address, tab ? title(many ? { ...tab, named: false } : tab, many ? a : leads.get(a.tab)) : (a.title || a.program?.name || "")];
    }));
    const label = (a) => labels.get(a.address);
    const detail = new Map(list.map(a => [a.address, /^\d+$/.test(label(a)) ? null : label(a)]));
    const seen = {};
    for (const a of list) { const k = `${a.space_name}\u0000${detail.get(a.address) ?? ""}`; seen[k] = (seen[k] ?? 0) + 1; }
    for (const a of list) {
      if (detail.get(a.address) == null && seen[`${a.space_name}\u0000`] > 1) detail.set(a.address, label(a));
    }
    if (byProject) {
      const counts = new Map();
      const nameOf = a => detail.get(a.address) ?? a.program?.name ?? a.address;
      for (const a of list) {
        const key = `${a.space}\0${nameOf(a)}`;
        counts.set(key, (counts.get(key) ?? 0) + 1);
      }
      for (const a of list) {
        const name = nameOf(a);
        detail.set(a.address, counts.get(`${a.space}\0${name}`) > 1 ? `${name} · ${a.address.split("/").at(-1)}` : name);
      }
    }

    const row = (a, indent = 8, subs = [], folded = false, forced = false) => {
      const pic = icon(a.program, 15, t.foreground);
      const toggle = subs.length > 0 && !forced ? (_e, cx) => {
        cx.stop_propagation();
        localStorage.setItem("helpers.folded", JSON.stringify({ ...helperChoices(), [a.address]: !folded }));
        cx.notify();
      } : null;
      const helperStatus = folded ? subs.reduce((top, kid) => rank(kid.status) > rank(top) ? kid.status : top, null) : null;
      const more = detail.get(a.address);
      // An agent on another machine (`vps/t7`) says which.
      const machine = a.address.includes("/") ? a.address.split("/")[0] : null;
      const when = this.since(a);
      const idle = a.status === "idle" && !a.focused;
      const isPinned = a.pinned;
      const pin = div()
        .id(`pin-${a.address}`)
        .flex_none()
        .p(2)
        .rounded(4)
        .text_color(t.dim)
        .cursor_pointer()
        .hover((s) => s.bg(t.hover).text_color(t.foreground))
        .tooltip(isPinned ? "Unpin" : byProject ? "Pin to the top of this space" : "Pin to the top")
        .on_click((_e, cx) => {
          cx.stop_propagation();
          run("terminal.pin", { terminal: a.address, pinned: !isPinned });
          // The row moves away from under the pointer, and no hover-out comes.
          this.hovered = null;
          cx.notify();
        })
        .child(svg(`mods/workspace-chrome/${isPinned ? "pin-off" : "pin"}.svg`).size(13));
      // Under a space header the space goes without saying; an automatic tab number says nothing.
      // Without a space header above (priority, pinned) the row names its space.
      const full = !byProject && (byPriority || isPinned);
      const name = full ? a.space_name || label(a) : more ?? (/^\d+$/.test(label(a)) ? a.program?.name || label(a) : label(a));
      return h_flex()
        .id(`ag-${a.address}`)
        .pl(indent).pr(8)
        .h(30)
        .flex_none()
        .rounded(7)
        .items_center()
        .gap(7)
        .when(a.focused, (el) => el.bg(t.selected))
        .tooltip(byProject ? `${name} · ${a.address}` : [a.space_name, more, machine].filter(Boolean).join(" · "))
        .cursor_pointer()
        .hover((s) => s.bg(t.hover))
        .on_hover((on, cx) => {
          if (on) this.hovered = a.address;
          else if (this.hovered === a.address) this.hovered = null;
          cx.notify();
        })
        .on_click(() => a.pane ? run("pane.focus", { pane: a.pane }) : this.peek(a.address))
        .when(Boolean(pic), el => el.child(div().id(`agent-fold-${a.address}`).flex_none().child(pic)
          .when(Boolean(toggle), el => el.on_click(toggle))))
        .child(h_flex().flex_1().min_w(0).gap(5).items_center()
          .child(div().min_w(0).max_w(full && more ? 120 : 200).truncate().text_color(idle ? t.muted : t.foreground).child(name))
          .when(full && Boolean(more), el => el.child(div().flex_1().min_w(0).truncate().text_color(t.dim).child(`\u00b7 ${more}`))))
        .when(!byProject && Boolean(machine), el => el.child(div().text_size(10).text_color(t.dim).child(machine)))
        .when(subs.length > 0, el => el.child(h_flex().id(`fold-${a.address}`).gap(2).flex_none().items_center()
          .text_size(11.5).text_color(folded ? t[helperStatus] ?? t.dim : t.dim)
          .when(Boolean(toggle), btn => btn.h(18).px(3).rounded(4).cursor_pointer()
            .hover(s => s.bg(t.hover).text_color(t.foreground))
            .tooltip(folded ? "Show helpers" : "Hide helpers").on_click(toggle))
          .child(svg(`mods/workspace-chrome/chevron-${folded ? "right" : "down"}.svg`).size(11).flex_none())
          .when(folded, btn => btn.child(String(subs.length)))))
        .when(a.pane && this.hovered === a.address, el => el.child(pin))
        .when(this.hovered !== a.address && Boolean(when), el => el.child(div().flex_none().text_size(11.5).text_color(t.dim).child(duration(now - when))))
        .child(this.status(t, a, byProject || (byPriority && !isPinned)));
    };

    // Groups in list order: spaces (grouped) or priority sections. Agents of a
    // space are next to each other in agents(), so neighbours make a group.
    const groups = pinned.length ? [{ id: "pinned", label: "Pinned", status: null, members: pinned }] : [];
    for (const a of collapsed || projects ? [] : rest) {
      const r = rankOf(a) || RANK.idle;
      const id = byPriority ? `sec-${r}` : `sp-${a.space}`;
      if (groups.at(-1)?.id === id) groups.at(-1).members.push(a);
      else groups.push({ id, label: byPriority ? SECTION[r] : a.space_name || "", status: byPriority ? SECTION_STATUS[r] : null, members: [a] });
    }

    const sectionRows = (g) => {
      const idle = g.status === "idle";
      const open = idle ? this.idleOpen : !this.folded.has(g.id);
      const top = !open && !byPriority ? g.members.reduce((m, a) => Math.max(m, rankOf(a)), 0) : 0;
      const header = h_flex().id(g.id).mt(4).h(26).px(8).gap(7).flex_none().items_center().text_size(11.5)
        .text_color(idle ? t.muted : t[g.status] ?? t.dim)
        .child(div().font_medium().truncate().child(g.label))
        .when(byPriority || !open, el => el.child(div().text_color(t.dim).child(String(g.members.length))))
        .rounded(7).hover(s => s.bg(t.hover)).cursor_pointer()
        .on_click((_e, cx) => {
          if (idle) {
            this.idleOpen = !open;
            localStorage.setItem("idle.open", String(this.idleOpen));
          } else if (open) this.folded.add(g.id);
          else this.folded.delete(g.id);
          cx.notify();
        })
        .child(div().flex_1())
        .when(top > RANK.idle, el => el.child(this.status(t, { status: SECTION_STATUS[top] }, true)))
        .when(!open || idle, el => el.child(svg(`mods/workspace-chrome/chevron-${open ? "down" : "right"}.svg`).size(13).flex_none().text_color(t.dim)));
      return open ? [header, ...g.members.flatMap(withKids)] : [header];
    };
    const rows = projects ? projectRows(projects, this.foldedProjects, t, {
      agent: (a, indent) => row(a, indent),
      status: status => this.status(t, { status }, true),
      toggle: (id, cx) => {
        if (!this.foldedProjects.delete(id)) this.foldedProjects.add(id);
        localStorage.setItem("project-folds", JSON.stringify([...this.foldedProjects]));
        cx.notify();
      },
    }) : collapsed
      ? list.map((a, i) => this.railRow(a, i, label(a), t))
      : groups.flatMap(sectionRows);

    return v_flex()
      .size_full()
      .min_h(0)
      .text_size(13)
      .when(!collapsed, el => el.child(h_flex().h(30).flex_none().px(8).mx(8).mt(6).items_center().justify_between()
        .text_size(11.5).font_medium().text_color(t.dim)
        .child(h_flex().gap(6).items_center().child("Agents")
          .when(count > 0, title => title.child(div().opacity(0.8).child(String(count))))
          .when(needs > 0, title => title.child(div().text_color(t.blocked).child(`${needs} ${needs === 1 ? "needs" : "need"} you`))))
        .child(h_flex().id("ag-sort").size(26).flex_none().items_center().justify_center().rounded(7)
          .text_color(t.dim).hover(s => s.bg(t.hover).text_color(t.foreground)).cursor_pointer()
          .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
          .on_click(() => openOverlay({ mod: "agents-plus", kind: "popup", width: 200, height: 170, props: { sortMenu: true } }))
          .tooltip(`Sort agents: ${sort.label}`)
          .child(svg(`mods/workspace-chrome/${sort.icon}.svg`).size(15)))))
      .when(count === 0 && !collapsed, el => el.child(div().px(16).text_size(12).line_height("18px").text_color(t.dim)
        .tooltip("Older versions and agents inside tmux may not report it.")
        .child("Agents show up here once they report their status.")))
      .child(v_flex().id("ag-list").flex_1().min_h(0).px(collapsed ? 0 : 8)
        .when(collapsed, el => el.py(4))
        .overflow_y_scrollbar().mode("hover").children(rows))
      .when(collapsed, el => el.child(h_flex().h(28).flex_none().items_center().justify_center()
        .child(h_flex().id("collapse").w(RAIL_CELL).h(24).rounded(6).items_center().justify_center()
          .text_color(t.muted).cursor_pointer().hover(s => s.bg(t.hover).text_color(t.foreground))
          .tooltip("Expand sidebar")
          .on_click(expandSidebar)
          .child(svg("mods/workspace-chrome/sidebar.svg").size(14)))));
  }
}
