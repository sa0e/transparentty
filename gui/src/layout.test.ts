import { describe, expect, test } from "bun:test";
import {
  defaultPanelsOf,
  forgetLayout,
  PANELS,
  type Preferences,
  panelsOn,
  SHARED_PANELS,
  savedLayout,
  saveLayout,
  withoutPanels,
} from "./layout.ts";

function preferences(
  initial: Record<string, string> = {},
): Preferences & { held: Map<string, string> } {
  const held = new Map(Object.entries(initial));
  return {
    held,
    getItem: (key) => held.get(key) ?? null,
    setItem: (key, value) => void held.set(key, value),
    removeItem: (key) => void held.delete(key),
  };
}

const BROKEN: Preferences = {
  getItem: () => {
    throw new Error("storage is switched off");
  },
  setItem: () => {
    throw new Error("storage is full");
  },
  removeItem: () => {
    throw new Error("storage is switched off");
  },
};

describe("the saved layout", () => {
  test("comes back as it was saved", () => {
    const store = preferences();
    const layout = { grid: { root: { size: 640 } }, panels: { inspector: {} } };

    saveLayout(store, layout);

    expect(savedLayout(store)).toEqual(layout);
  });

  test("is absent before anything was saved", () => {
    expect(savedLayout(preferences())).toBeUndefined();
  });

  test("is absent after it was forgotten", () => {
    const store = preferences();
    saveLayout(store, { grid: {} });

    forgetLayout(store);

    expect(savedLayout(store)).toBeUndefined();
    expect(store.held.size).toBe(0);
  });

  test("is absent when what was stored is not JSON", () => {
    const store = preferences();
    saveLayout(store, {});
    for (const key of store.held.keys()) store.held.set(key, "{ damaged");

    expect(savedLayout(store)).toBeUndefined();
  });

  test("does without storage that fails", () => {
    expect(savedLayout(BROKEN)).toBeUndefined();
    expect(() => saveLayout(BROKEN, {})).not.toThrow();
    expect(() => forgetLayout(BROKEN)).not.toThrow();
  });
});

describe("PANELS", () => {
  test("opens every panel beside one that is opened before it", () => {
    const opened: string[] = [];
    for (const panel of PANELS) {
      if (panel.opensAt !== undefined) expect(opened).toContain(panel.opensAt.beside);
      opened.push(panel.id);
    }
    expect(new Set(opened).size).toBe(PANELS.length);
  });
});

describe("withoutPanels", () => {
  const leaf = (id: string, views: string[], activeView = views[0], size = 100) => ({
    type: "leaf",
    data: { id, views, activeView },
    size,
  });
  const panel = (id: string) => [id, { id, contentComponent: id, title: id }];
  // Session at the left, then the agent with its history, then the inspector's group holding the shared four.
  const saved = {
    grid: {
      root: {
        type: "branch",
        data: [
          leaf("1", ["conversations"]),
          leaf("2", ["conversation", "history"]),
          leaf("3", ["inspector", "tools", "rules", "prompts", "agents", "events"], "rules"),
        ],
        size: 900,
      },
      width: 1400,
      height: 900,
      orientation: "HORIZONTAL",
    },
    panels: Object.fromEntries(
      [
        "conversations",
        "conversation",
        "history",
        "inspector",
        "tools",
        "rules",
        "prompts",
        "agents",
        "events",
      ].map(panel),
    ),
    activeGroup: "3",
  };

  test("takes the shared panels out of their group and keeps the rest as it was", () => {
    const kept = withoutPanels(saved, SHARED_PANELS) as typeof saved;

    expect(kept.grid.root.data[2]).toEqual(leaf("3", ["inspector", "events"], "inspector"));
    expect(kept.grid.root.data.slice(0, 2)).toEqual(saved.grid.root.data.slice(0, 2));
    expect(Object.keys(kept.panels)).toEqual([
      "conversations",
      "conversation",
      "history",
      "inspector",
      "events",
    ]);
    expect(kept.activeGroup).toBe("3");
    expect(kept.grid.width).toBe(1400);
  });

  test("drops a group left empty, a branch left empty, and the active group with them", () => {
    const own = {
      ...saved,
      grid: {
        ...saved.grid,
        root: {
          type: "branch",
          data: [
            leaf("1", ["conversation"]),
            { type: "branch", data: [leaf("4", ["tools", "rules"])], size: 300 },
          ],
          size: 900,
        },
      },
      activeGroup: "4",
    };
    const kept = withoutPanels(own, SHARED_PANELS) as typeof own;

    expect(kept.grid.root.data).toEqual([leaf("1", ["conversation"])]);
    expect("activeGroup" in kept).toBe(false);
  });

  test("leaves nothing when every panel was shared, and gives back what is not an arrangement", () => {
    const only = { ...saved, grid: { ...saved.grid, root: leaf("1", ["tools"]) } };

    expect(withoutPanels(only, SHARED_PANELS)).toBeUndefined();
    expect(withoutPanels("damaged", SHARED_PANELS)).toBe("damaged");
    expect(withoutPanels(undefined, SHARED_PANELS)).toBeUndefined();
  });
});

describe("each side of the switch (ADR-0054)", () => {
  test("keeps an arrangement of its own, the coding sessions' under the key there always was", () => {
    const store = preferences({ "transparentty.layout.1": JSON.stringify({ grid: "code" }) });
    saveLayout(store, { grid: "chat" }, true);
    expect(savedLayout(store)).toEqual({ grid: "code" });
    expect(savedLayout(store, true)).toEqual({ grid: "chat" });
    forgetLayout(store, true);
    expect(savedLayout(store, true)).toBeUndefined();
    expect(savedLayout(store)).toEqual({ grid: "code" });
  });

  test("a chat opens with the Agent, Monitor before Inspector, Usage and Events, History, then Chat", () => {
    expect(defaultPanelsOf(false)).toBe(PANELS);
    const chat = defaultPanelsOf(true);
    expect(chat.map(({ id }) => id)).toEqual([
      "conversation",
      "monitor",
      "inspector",
      "usage",
      "events",
      "history",
      "conversations",
    ]);
    expect(chat.find(({ id }) => id === "monitor")?.opensAt).toEqual({
      beside: "conversation",
      direction: "right",
    });
    expect(chat.find(({ id }) => id === "conversations")?.title).toBe("Chat");
  });

  test("names the Session panel Chat on the Chat side, and every panel is in either side's menu", () => {
    const title = (chat: boolean) => panelsOn(chat).find(({ id }) => id === "conversations")?.title;
    expect(title(false)).toBe("Session");
    expect(title(true)).toBe("Chat");
    expect(panelsOn(true).map(({ id }) => id)).toEqual(PANELS.map(({ id }) => id));
  });
});
