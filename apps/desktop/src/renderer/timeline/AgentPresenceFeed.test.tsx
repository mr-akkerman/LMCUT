// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render } from "@testing-library/react";
import type { AgentPresence } from "../agent/presence";
import { useAgentPresenceStore } from "../agent/presence";
import { useProjectStore } from "../state/projectStore";
import { ROOT_ID, summaryFixture } from "../testing/summaryFixture";
import { AgentPresencePlayhead } from "./AgentPresence";

// Not the real feed's output: with no active session the real feed derives
// null, so this value surviving shows the feed never ran.
const planted: AgentPresence = {
  state: "working", session_id: "sess-1", client: "Example Agent", connection_id: "conn-1",
  place: { composition_id: ROOT_ID, t_us: 0 },
};

afterEach(() => { cleanup(); useAgentPresenceStore.setState({ presence: null }); });

describe("agent presence feed on the timeline", () => {
  it("runs only while the timeline shows", () => {
    useProjectStore.getState().apply(summaryFixture({ root: { duration_us: 1_000_000 } }));
    useAgentPresenceStore.setState({ presence: planted });
    const view = render(<AgentPresencePlayhead compositionId={null} pxPerSec={100} visible={false} />);
    expect(useAgentPresenceStore.getState().presence).toBe(planted);
    view.rerender(<AgentPresencePlayhead compositionId={null} pxPerSec={100} visible />);
    expect(useAgentPresenceStore.getState().presence).toBeNull();
  });
});
