import { describe, expect, test } from "bun:test";
import type { AgentEvent } from "../../src/core/agent-event.ts";
import { createEventStore, incrementalFold } from "./event-store.ts";

const chunk = (id: number): AgentEvent => ({ id, time: 0, kind: "wire_response_chunk", text: "x" });

describe("createEventStore", () => {
  test("holds events in the order they were added and knows the last id", () => {
    const store = createEventStore();
    expect(store.lastId()).toBe(0);

    store.add(chunk(1));
    store.add(chunk(2));

    expect(store.events().map((event) => event.id)).toEqual([1, 2]);
    expect(store.lastId()).toBe(2);
  });

  test("ignores an event it already holds, so a replayed stream does no harm", () => {
    const store = createEventStore();
    let told = 0;
    store.subscribe(() => {
      told += 1;
    });

    for (const id of [1, 2, 1, 2, 3]) store.add(chunk(id));

    expect(store.events().map((event) => event.id)).toEqual([1, 2, 3]);
    expect(told).toBe(3);
  });

  test("adds several events and tells its listeners once", () => {
    const store = createEventStore();
    store.add(chunk(1));
    let told = 0;
    store.subscribe(() => {
      told += 1;
    });

    store.addAll([chunk(1), chunk(2), chunk(3)]);
    store.addAll([chunk(2), chunk(3)]);
    store.addAll([]);

    expect(store.events().map((event) => event.id)).toEqual([1, 2, 3]);
    expect(told).toBe(1);
  });

  test("stops telling a listener that has unsubscribed", () => {
    const store = createEventStore();
    let told = 0;
    const unsubscribe = store.subscribe(() => {
      told += 1;
    });

    store.add(chunk(1));
    unsubscribe();
    store.add(chunk(2));

    expect(told).toBe(1);
  });
});

describe("incrementalFold", () => {
  test("applies the step to each event once, however often it is asked", () => {
    const store = createEventStore();
    const steps: number[] = [];
    const sum = incrementalFold<number>((total, event) => {
      steps.push(event.id);
      return total + event.id;
    }, 0);

    store.add(chunk(1));
    store.add(chunk(2));
    expect(sum(store.events())).toBe(3);
    expect(sum(store.events())).toBe(3);
    store.add(chunk(3));
    expect(sum(store.events())).toBe(6);

    expect(steps).toEqual([1, 2, 3]);
  });

  test("returns the very same value when nothing was added, so a view is not drawn again", () => {
    const store = createEventStore();
    const collect = incrementalFold<number[]>((ids, event) => [...ids, event.id], []);
    store.add(chunk(1));

    expect(collect(store.events())).toBe(collect(store.events()));
  });

  test("gives a fold that starts late everything that already happened", () => {
    const store = createEventStore();
    for (const id of [1, 2, 3]) store.add(chunk(id));

    const late = incrementalFold<number>((total) => total + 1, 0);

    expect(late(store.events())).toBe(3);
  });

  test("passes over the events up to the id it starts after, then takes every later one", () => {
    const store = createEventStore();
    for (const id of [1, 2, 3]) store.add(chunk(id));
    const collect = incrementalFold<number[]>((ids, event) => [...ids, event.id], [], 2);

    expect(collect(store.events())).toEqual([3]);
    store.add(chunk(4));
    expect(collect(store.events())).toEqual([3, 4]);
  });
});
