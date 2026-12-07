// @vitest-environment jsdom
// Editing's Briefs row: the briefs placed on THIS timeline's composition, on
// the timeline's own axis, numbered as Screening numbers them; a press selects
// the brief and seeks this composition to its start.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";

import i18n from "../i18n";
import { selectBrief, selectedBriefId } from "../state/briefSelectionStore";
import { useBriefs } from "../state/briefsStore";
import { useProjectStore } from "../state/projectStore";
import { compositionFixture, ROOT_ID, summaryFixture } from "../testing/summaryFixture";
import type { BriefPlace, BriefView } from "../../shared/brief";
import { BriefLane } from "./BriefLane";

const mocks = vi.hoisted(() => ({ seekLocalUs: vi.fn() }));
vi.mock("../state/briefsStore", async (importOriginal) => {
  const real = await importOriginal<typeof import("../state/briefsStore")>();
  return { ...real, useBriefsConsumer: () => {} };
});
vi.mock("../state/playheadProjection", async (importOriginal) => {
  const real = await importOriginal<typeof import("../state/playheadProjection")>();
  return { ...real, seekLocalUs: mocks.seekLocalUs };
});

const GROUP_ID = "comp-group";
const PX_PER_SEC = 100;

function brief(id: string, place: BriefPlace, end: number | null = null): BriefView {
  const t = "t_us" in place ? place.t_us : null;
  return {
    id, text: `text ${id}`, place, status: "open", revision: 1, reply: null, reply_to: null, reverts: null,
    created_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-01T00:00:00Z",
    placed: true, composition_id: place.composition_id, t_us: t, end_t_us: end,
  };
}

const frame = (composition_id: string, t_us: number): BriefPlace => ({ kind: "frame", composition_id, t_us, follow: null });
const range = (composition_id: string, t_us: number, end_t_us: number): BriefPlace => ({ kind: "range", composition_id, t_us, end_t_us, follow: null });

const lane = (compositionId: string | null) =>
  render(<BriefLane compositionId={compositionId} pxPerSec={PX_PER_SEC} widthPx={2000} fpsNum={25} fpsDen={1} />);

beforeEach(async () => {
  await i18n.changeLanguage("en-US");
  mocks.seekLocalUs.mockReset();
  act(() => {
    useProjectStore.getState().apply(
      summaryFixture({ groups: [compositionFixture({ id: GROUP_ID })] }),
    );
    useBriefs.setState({
      briefs: [
        brief("a", frame(ROOT_ID, 1_000_000)),
        brief("b", frame(GROUP_ID, 2_000_000)),
        brief("c", range(ROOT_ID, 3_000_000, 5_000_000), 5_000_000),
      ],
      loaded: true,
    });
  });
});

afterEach(() => {
  cleanup();
  act(() => {
    selectBrief(null);
    useBriefs.setState({ briefs: [], loaded: false });
  });
});

describe("BriefLane", () => {
  it("draws the briefs of its own composition, numbered as in Screening, on the timeline axis", () => {
    lane(null);
    const marks = screen.getAllByTestId("timeline-brief");
    expect(marks.map((m) => m.getAttribute("data-brief-id"))).toEqual(["a", "c"]);
    expect(marks.map((m) => m.textContent)).toEqual(["1", "3"]);
    expect(marks[0]!.style.left).toBe(`${1 * PX_PER_SEC}px`);
    expect(marks[1]!.style.left).toBe(`${3 * PX_PER_SEC}px`);
    expect(marks[1]!.style.width).toBe(`${2 * PX_PER_SEC}px`);
  });

  it("draws a Group's briefs on the Group's timeline only", () => {
    lane(GROUP_ID);
    expect(screen.getAllByTestId("timeline-brief").map((m) => m.getAttribute("data-brief-id"))).toEqual(["b"]);
  });

  it("selects the brief and seeks this composition to its start on a press", () => {
    lane(GROUP_ID);
    fireEvent.click(screen.getByTestId("timeline-brief"));
    expect(selectedBriefId()).toBe("b");
    expect(mocks.seekLocalUs).toHaveBeenCalledWith(GROUP_ID, 2_000_000);
    expect(screen.getByTestId("timeline-brief").getAttribute("aria-pressed")).toBe("true");
  });
});
