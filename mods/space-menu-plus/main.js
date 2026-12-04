// SPDX-License-Identifier: Apache-2.0
// Modified for Herdr Plus from Herdr Desktop v0.1.16 (see NOTICE).

// Space context menu. ↑/↓ move, Enter runs, Esc closes.

import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { run, props, closeOverlay, openOverlay, theme, keys, spaces, panes, exec, checking, shared, setShared, window } from "herdr";

const PALETTE = [
  ["ansi6", "Cyan"], ["ansi3", "Yellow"], ["ansi4", "Blue"],
  ["ansi5", "Magenta"], ["ansi2", "Green"], ["ansi1", "Red"],
];
const DEFAULT_COLOR = PALETTE[0][0];

// Where a space is now: its first terminal's live folder, else where it was made.
function place(s) {
  const tabs = new Set((s.tabs ?? []).map((c) => c.id));
  return panes().find((p) => tabs.has(p.tab) && p.cwd)?.cwd || s.folder;
}

// A space's checkout: "main" (a repo's own), "linked" (a worktree), or null.
async function checkout(folder, on) {
  const top = await exec("git", ["rev-parse", "--show-toplevel"], { cwd: folder, on });
  const common = await exec("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd: folder, on });
  if (top.code !== 0 || common.code !== 0) return null;
  return common.stdout.trim() === `${top.stdout.trim()}/.git` ? "main" : "linked";
}

function items(id, git) {
  return [
    ["Rename", "space.rename", { id }],
    ...(git ? [
      ["New branch and worktree…", "worktree", { space: id, action: "new-branch" }, "mod.open:worktree-from-branch"],
      ["Checkout existing branch…", "worktree", { space: id, action: "existing" }],
      ["Open worktree", "worktree", { space: id, action: "open" }],
    ] : []),
    ...(git === "linked" ? [["Remove worktree", "worktree", { space: id, action: "remove" }, "workspace-git-status.remove-worktree"]] : []),
    ["Color", "color"],
    ["Close", "space.close", { id }],
  ];
}

const itemId = ([, command, args]) => args?.action ?? command;
const icon = (name, size) => svg(`mods/workspace-chrome/${name}.svg`).size(size).flex_none();

function menuIcon(command) {
  return icon(command === "space.close" ? "x" : command === "space.rename" ? "square-pen"
    : command === "color" ? "circle-check" : "git-branch", 14);
}

function shortcut(action, bindings, section, mac) {
  const binding = bindings.find(b => b.section === section && b.action === action)
    ?? bindings.find(b => b.section === "global" && b.action === action);
  if (!binding) return "";
  const modifiers = mac
    ? { secondary: "⌘", cmd: "⌘", super: "⌘", win: "⌘", ctrl: "⌃", shift: "⇧", alt: "⌥", fn: "Fn" }
    : { secondary: "Ctrl", cmd: "Super", super: "Super", win: "Super", ctrl: "Ctrl", shift: "Shift", alt: "Alt", fn: "Fn" };
  return binding.keys.split(/\s+/).map(stroke => stroke.split("-")
    .map(key => modifiers[key.toLowerCase()] ?? key.toUpperCase()).join(mac ? "" : "+")).join(", ");
}

export default class Menu extends View {
  init(_props, cx) {
    this.active = "space.rename";
    this.colors = false;
    this.colorAt = -1;
    this.git = null;
    this.handle = cx.focus_handle();
    this.handle.focus();
    if (checking()) return;
    const space = spaces().find(s => s.id === props()?.space);
    const folder = space && place(space);
    if (folder)
      cx.spawn(async (cx) => {
        this.git = await checkout(folder, space.machine).catch(() => null);
        cx.notify();
      });
  }

  choose(it) {
    if (it[1] === "color") {
      this.active = "color";
      this.colors = !this.colors;
      this.colorAt = -1;
      return;
    }
    closeOverlay(props()?.overlay);
    if (it[1] === "worktree") {
      const p = it[2];
      if (p.action === "new-branch" || p.action === "existing") {
        openOverlay({ mod: "worktree-from-branch", kind: "dialog", width: 480, height: 418, props: { space: p.space, mode: p.action } });
      } else openOverlay({ mod: "worktree", kind: "dialog", ...(p.action === "open" ? { width: 560, height: 480 } : { width: 440, height: 260 }), props: p });
    } else run(it[1], it[2]);
  }

  chooseColor(token) {
    const { space, overlay } = props();
    if (spaces().some(s => s.id === space)) setShared("space.colors", { ...(shared("space.colors") ?? {}), [space]: token });
    closeOverlay(overlay);
  }

  swatches(t, space) {
    const selected = shared("space.colors")?.[space] ?? DEFAULT_COLOR;
    return h_flex().h(33).flex_none().px(6).gap(3).items_center().children(PALETTE.map(([token, name], i) =>
      h_flex().id(`swatch-${token}`).size(28).items_center().justify_center().rounded(5)
        .tooltip(name).cursor_pointer().hover(s => s.bg(t.hover))
        .when(i === this.colorAt, el => el.bg(t.selected))
        .on_click(() => this.chooseColor(token))
        .child(h_flex().size(16).items_center().justify_center().rounded(4).bg(t[token])
          .when(token === selected, el => el.child(icon("check", 11).text_color(t.chrome))))));
  }

  render() {
    const t = theme();
    const { space, overlay } = props() ?? {};
    const list = items(space, this.git);
    const at = list.findIndex(it => itemId(it) === this.active);
    const bindings = keys();
    const section = `layout:${shared("layout")}`;
    const mac = window()?.platform === "macos";
    return v_flex()
      .id("menu")
      .track_focus(this.handle)
      .w_full()
      .min_h(0)
      .p(5)
      .bg(t.popover)
      .text_size(12.8)
      .on_key_down((e, cx) => {
        if (e.key === "escape") {
          if (this.colors) { this.colors = false; this.colorAt = -1; }
          else closeOverlay(overlay);
        } else if (e.key === "down" || e.key === "up") {
          this.colorAt = -1;
          this.active = itemId(list[(at + (e.key === "down" ? 1 : list.length - 1)) % list.length]);
        } else if (this.colors && (e.key === "left" || e.key === "right")) {
          const count = PALETTE.length;
          this.active = "color";
          this.colorAt = this.colorAt < 0 ? (e.key === "right" ? 0 : count - 1)
            : (this.colorAt + (e.key === "right" ? 1 : count - 1)) % count;
        } else if (e.key === "enter") {
          if (this.colors && this.colorAt >= 0) this.chooseColor(PALETTE[this.colorAt][0]);
          else this.choose(list[at]);
        } else return;
        cx.stop_propagation();
        cx.notify();
      })
      .children(list.map((it, i) => {
        const [label, command, , action = command] = it;
        const hint = command !== "color" && shortcut(action, bindings, section, mac);
        return v_flex().flex_none()
          .when(command === "space.close", el => el.child(div().mx(7).my(4).h(1).bg(t.border)))
          .child(h_flex().id(`mi-${itemId(it)}`).h(31).px(8).gap(9).rounded(7).items_center()
            .text_color(t.foreground).when(i === at, el => el.bg(t.selected)).hover(s => s.bg(t.hover)).cursor_pointer()
            .on_click((_e, cx) => { this.choose(it); cx.notify(); })
            .child(menuIcon(command).text_color(t.muted))
            .child(div().flex_1().truncate().child(label))
            .when(Boolean(hint), el => el.child(div().flex_none().text_size(11).text_color(t.dim).child(hint)))
            .when(command === "color", el => el.child(icon(`chevron-${this.colors ? "down" : "right"}`, 11).text_color(t.dim))))
          .when(command === "color" && this.colors, el => el.child(this.swatches(t, space)));
      }));
  }
}
