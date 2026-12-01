import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { stopGroupRoomRuns, type ActiveRoomRunSession } from "./groupRoomRuns";
import {
  __resetOrchestratorRoomsForTests,
  addGroupRoomParticipant,
  addOrchestratorTemplate,
  appendGroupRoomMessage,
  bindGroupRoomParticipantThread,
  buildOrchestratorDispatchPrompt,
  buildRoomTurnPrompt,
  canAdvanceGroupRoomRound,
  clampGroupRoomMaxRounds,
  clearGroupRoomMessages,
  collectOrphanedGroupRoomThreadRefs,
  createGroupRoom,
  deleteGroupRoom,
  deleteOrchestratorTemplate,
  getGroupRoomsSnapshot,
  getMasterOrchestratorSnapshot,
  GROUP_ROOM_DEFAULT_ROUNDS,
  GROUP_ROOM_MAX_PARTICIPANTS,
  GROUP_ROOM_MAX_ROUNDS,
  GROUP_ROOMS_STORAGE_KEY,
  MASTER_ORCHESTRATOR_STORAGE_KEY,
  normalizeParticipantHandle,
  parseRoomProjectKey,
  reloadOrchestratorRoomsFromStorage,
  removeGroupRoomParticipant,
  resetOrchestratorTemplates,
  resolveMentionedParticipants,
  setActiveGroupRoom,
  setPinnedOrchestratorThread,
  setShowOrchestratorInSidebar,
  subscribeGroupRooms,
  subscribeMasterOrchestrator,
  updateGroupRoom,
  updateGroupRoomMessage,
  updateGroupRoomParticipant,
} from "./orchestratorRooms";

function createMemoryStorage(): Storage {
  const data = new Map<string, string>();
  return {
    get length() {
      return data.size;
    },
    clear() {
      data.clear();
    },
    getItem(key) {
      return data.get(key) ?? null;
    },
    key(index) {
      return [...data.keys()][index] ?? null;
    },
    removeItem(key) {
      data.delete(key);
    },
    setItem(key, value) {
      data.set(key, String(value));
    },
  };
}

describe("orchestratorRooms", () => {
  beforeEach(() => {
    vi.stubGlobal("localStorage", createMemoryStorage());
    __resetOrchestratorRoomsForTests();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    __resetOrchestratorRoomsForTests();
  });

  describe("master orchestrator state & persistence", () => {
    it("defaults to sidebar visible, unbound thread, and built-in templates", () => {
      const state = getMasterOrchestratorSnapshot();
      expect(state.showInSidebar).toBe(true);
      expect(state.pinnedThreadRef).toBeNull();
      expect(state.templates.length).toBeGreaterThanOrEqual(3);
    });

    it("supports toggling sidebar visibility and binding/unbinding master thread", () => {
      setShowOrchestratorInSidebar(false);
      expect(getMasterOrchestratorSnapshot().showInSidebar).toBe(false);

      setShowOrchestratorInSidebar(true);
      expect(getMasterOrchestratorSnapshot().showInSidebar).toBe(true);

      setPinnedOrchestratorThread({
        environmentId: "env-local",
        threadId: "thread-master-1",
        projectKey: "env-local:proj-1",
        title: "总控管家",
      });
      expect(getMasterOrchestratorSnapshot().pinnedThreadRef).toEqual({
        environmentId: "env-local",
        threadId: "thread-master-1",
        projectKey: "env-local:proj-1",
        title: "总控管家",
      });

      setPinnedOrchestratorThread(null);
      expect(getMasterOrchestratorSnapshot().pinnedThreadRef).toBeNull();
    });

    it("supports adding, deleting, and resetting quick templates", () => {
      const initialCount = getMasterOrchestratorSnapshot().templates.length;
      const added = addOrchestratorTemplate({
        title: "上线前最终复核",
        tag: "发布",
        content: "核对所有改动与回滚预案。",
        includeSituationContext: false,
      });
      expect(added).not.toBeNull();
      expect(getMasterOrchestratorSnapshot().templates).toHaveLength(initialCount + 1);

      expect(deleteOrchestratorTemplate(added!.id)).toBe(true);
      expect(getMasterOrchestratorSnapshot().templates).toHaveLength(initialCount);

      const firstId = getMasterOrchestratorSnapshot().templates[0]!.id;
      expect(deleteOrchestratorTemplate(firstId)).toBe(true);
      expect(getMasterOrchestratorSnapshot().templates).toHaveLength(initialCount - 1);

      const reset = resetOrchestratorTemplates("zh-CN");
      expect(reset.length).toBe(initialCount);
      expect(reset.some((item) => item.id === firstId)).toBe(true);
    });

    it("reloads both orchestrator and rooms states from storage and notifies subscribers", () => {
      const orchestratorListener = vi.fn();
      const roomsListener = vi.fn();
      const unsubOrch = subscribeMasterOrchestrator(orchestratorListener);
      const unsubRooms = subscribeGroupRooms(roomsListener);

      localStorage.setItem(
        MASTER_ORCHESTRATOR_STORAGE_KEY,
        JSON.stringify({
          showInSidebar: false,
          pinnedThreadRef: {
            environmentId: "env-remote",
            threadId: "thread-99",
            title: "远端总控",
          },
          templates: [
            {
              id: "custom-1",
              title: "自定义指令",
              tag: "自建",
              content: "请检查状态",
              includeSituationContext: true,
            },
          ],
        }),
      );
      localStorage.setItem(
        GROUP_ROOMS_STORAGE_KEY,
        JSON.stringify({
          activeRoomId: "room-restored",
          rooms: [
            {
              id: "room-restored",
              name: "恢复的会议室",
              projectKey: "env-remote:proj-2",
              mode: "turn-based",
              maxRounds: 99,
              participants: [
                {
                  id: "m-1",
                  name: "Claude",
                  handle: "claude",
                  providerInstanceId: "claude-default",
                  model: "claude-opus-4-6",
                  rolePrompt: "审查者",
                },
              ],
              messages: [],
              createdAt: "2026-11-27T10:00:00.000Z",
              updatedAt: "2026-11-27T10:00:00.000Z",
            },
          ],
        }),
      );

      const reloaded = reloadOrchestratorRoomsFromStorage();
      expect(orchestratorListener).toHaveBeenCalledTimes(1);
      expect(roomsListener).toHaveBeenCalledTimes(1);
      expect(reloaded.orchestrator.showInSidebar).toBe(false);
      expect(reloaded.orchestrator.pinnedThreadRef?.threadId).toBe("thread-99");
      expect(reloaded.orchestrator.templates).toHaveLength(1);
      expect(reloaded.rooms.activeRoomId).toBe("room-restored");
      // Restored rooms still enforce hard maxRounds ceiling (6).
      expect(reloaded.rooms.rooms[0]?.maxRounds).toBe(GROUP_ROOM_MAX_ROUNDS);

      unsubOrch();
      unsubRooms();
    });

    it("builds orchestrator dispatch prompt with optional cross-project situation summary", () => {
      const withoutContext = buildOrchestratorDispatchPrompt({
        templateContent: "只执行当前指令",
        includeSituationContext: false,
        situation: { runningCount: 2, attentionCount: 1, errorCount: 1, items: [] },
        locale: "zh-CN",
      });
      expect(withoutContext).toBe("只执行当前指令");

      const withContext = buildOrchestratorDispatchPrompt({
        templateContent: "汇总阻塞",
        includeSituationContext: true,
        situation: {
          runningCount: 2,
          attentionCount: 1,
          errorCount: 1,
          items: [
            { kind: "attention", projectTitle: "stardust", threadTitle: "权限审批" },
            { kind: "error", projectTitle: "api", threadTitle: "单测失败" },
          ],
        },
        locale: "zh-CN",
      });
      expect(withContext).toContain("汇总阻塞");
      expect(withContext).toContain("进行中 2");
      expect(withContext).toContain("待确认 1");
      expect(withContext).toContain("出错 1");
      expect(withContext).toContain("stardust / 权限审批");
      expect(withContext).toContain("api / 单测失败");
    });
  });

  describe("group rooms CRUD & limits", () => {
    it("creates, updates, selects, and deletes rooms while enforcing participant & round bounds", () => {
      const room = createGroupRoom({
        name: "架构评审",
        projectKey: "env-1:proj-1",
        mode: "parallel",
        maxRounds: 10,
      });
      expect(room).not.toBeNull();
      expect(room!.maxRounds).toBe(GROUP_ROOM_MAX_ROUNDS);
      expect(getGroupRoomsSnapshot().activeRoomId).toBe(room!.id);

      const second = createGroupRoom({
        name: "第二房间",
        projectKey: "env-1:proj-2",
        mode: "turn-based",
      });
      expect(second!.maxRounds).toBe(GROUP_ROOM_DEFAULT_ROUNDS);
      expect(getGroupRoomsSnapshot().activeRoomId).toBe(second!.id);

      setActiveGroupRoom(room!.id);
      expect(getGroupRoomsSnapshot().activeRoomId).toBe(room!.id);

      // Add up to GROUP_ROOM_MAX_PARTICIPANTS (5); the 6th must be rejected.
      for (let i = 1; i <= GROUP_ROOM_MAX_PARTICIPANTS; i += 1) {
        const added = addGroupRoomParticipant(room!.id, {
          name: `成员${i}`,
          handle: `@member${i}`,
          providerInstanceId: "provider-a",
          model: `model-${i}`,
          rolePrompt: `角色 ${i}`,
        });
        expect(added).not.toBeNull();
        expect(added!.handle).toBe(`member${i}`);
      }
      const overflow = addGroupRoomParticipant(room!.id, {
        name: "第6位",
        handle: "sixth",
        providerInstanceId: "provider-a",
        model: "model-6",
      });
      expect(overflow).toBeNull();

      const firstMember = getGroupRoomsSnapshot().rooms.find((r) => r.id === room!.id)!
        .participants[0]!;
      const secondMember = getGroupRoomsSnapshot().rooms.find((r) => r.id === room!.id)!
        .participants[1]!;
      bindGroupRoomParticipantThread(room!.id, firstMember.id, {
        environmentId: "env-1",
        threadId: "thread-m1",
      });
      bindGroupRoomParticipantThread(room!.id, secondMember.id, {
        environmentId: "env-1",
        threadId: "thread-m2",
      });
      expect(
        getGroupRoomsSnapshot().rooms.find((r) => r.id === room!.id)!.participants[0]!.threadRef
          ?.threadId,
      ).toBe("thread-m1");
      expect(
        getGroupRoomsSnapshot().rooms.find((r) => r.id === room!.id)!.participants[1]!.threadRef
          ?.threadId,
      ).toBe("thread-m2");

      // Changing room project (even within the same environment) clears stale bound threadRefs on all members.
      updateGroupRoom(room!.id, { projectKey: "env-1:proj-2", maxRounds: 0 });
      const afterSameEnvProjectChange = getGroupRoomsSnapshot().rooms.find(
        (r) => r.id === room!.id,
      )!;
      expect(afterSameEnvProjectChange.maxRounds).toBe(1);
      expect(afterSameEnvProjectChange.participants[0]!.threadRef).toBeUndefined();
      expect(afterSameEnvProjectChange.participants[1]!.threadRef).toBeUndefined();

      // Re-bind and switch across environments as well.
      bindGroupRoomParticipantThread(room!.id, firstMember.id, {
        environmentId: "env-1",
        threadId: "thread-m1-next",
      });
      updateGroupRoom(room!.id, { projectKey: "env-2:proj-9" });
      const afterProjectChange = getGroupRoomsSnapshot().rooms.find((r) => r.id === room!.id)!;
      expect(afterProjectChange.participants[0]!.threadRef).toBeUndefined();

      updateGroupRoomParticipant(room!.id, firstMember.id, {
        name: "总架构师",
        handle: "Architect",
      });
      expect(
        getGroupRoomsSnapshot().rooms.find((r) => r.id === room!.id)!.participants[0]!.handle,
      ).toBe("architect");

      expect(removeGroupRoomParticipant(room!.id, firstMember.id)).toBe(true);
      expect(
        getGroupRoomsSnapshot().rooms.find((r) => r.id === room!.id)!.participants,
      ).toHaveLength(GROUP_ROOM_MAX_PARTICIPANTS - 1);

      const appended = appendGroupRoomMessage(room!.id, {
        role: "user",
        authorName: "我",
        text: "开始评审",
        round: 0,
        status: "done",
      });
      expect(appended).not.toBeNull();
      updateGroupRoomMessage(room!.id, appended!.id, { status: "done", text: "开始评审（更新）" });
      expect(getGroupRoomsSnapshot().rooms.find((r) => r.id === room!.id)!.messages[0]!.text).toBe(
        "开始评审（更新）",
      );

      expect(clearGroupRoomMessages(room!.id)).toBe(true);
      expect(getGroupRoomsSnapshot().rooms.find((r) => r.id === room!.id)!.messages).toHaveLength(
        0,
      );

      expect(deleteGroupRoom(room!.id)).toBe(true);
      expect(getGroupRoomsSnapshot().activeRoomId).toBe(second!.id);
    });

    it("stops running members after a room is restored from storage", async () => {
      const room = createGroupRoom({
        name: "评审",
        projectKey: "env-1:project-1",
        mode: "parallel",
      })!;
      for (const name of ["running", "idle"]) {
        const member = addGroupRoomParticipant(room.id, {
          name,
          handle: name,
          providerInstanceId: "provider-a",
          model: "model-a",
        })!;
        bindGroupRoomParticipantThread(room.id, member.id, {
          environmentId: "env-1",
          threadId: name,
        });
      }
      appendGroupRoomMessage(room.id, {
        role: "assistant",
        authorName: "成员",
        text: "",
        round: 1,
        status: "streaming",
        threadRef: { environmentId: "env-1", threadId: "starting" },
      });
      reloadOrchestratorRoomsFromStorage();
      const stopped: string[] = [];
      await stopGroupRoomRuns(
        room.id,
        null,
        (ref) => ref.threadId !== "idle",
        async (ref) => {
          stopped.push(ref.threadId);
        },
      );
      expect(stopped).toEqual(["running", "starting"]);
    });

    it("aborts the local room run and deduplicates member threads before deletion", async () => {
      const room = createGroupRoom({
        name: "评审",
        projectKey: "env-1:project-1",
        mode: "parallel",
      })!;
      const member = addGroupRoomParticipant(room.id, {
        name: "成员",
        handle: "member",
        providerInstanceId: "provider-a",
        model: "model-a",
      })!;
      const running = { environmentId: "env-1" as EnvironmentId, threadId: "running" as ThreadId };
      const starting = { ...running, threadId: "starting" as ThreadId };
      bindGroupRoomParticipantThread(room.id, member.id, running);
      const session: ActiveRoomRunSession = {
        roomId: room.id,
        aborted: false,
        offlineNotified: false,
        abortController: new AbortController(),
        activeThreads: new Map([
          ["running", running],
          ["starting", starting],
        ]),
      };
      const stopped: string[] = [];
      await stopGroupRoomRuns(
        room.id,
        session,
        () => true,
        async (ref) => {
          expect(session.aborted).toBe(true);
          expect(session.abortController.signal.aborted).toBe(true);
          stopped.push(ref.threadId);
        },
      );
      expect(stopped).toEqual(["running", "starting"]);
    });

    it("normalizes handles and parses project keys safely", () => {
      expect(normalizeParticipantHandle("  @@Claude Opus  ")).toBe("claude-opus");
      expect(normalizeParticipantHandle("", "审查员 A")).toBe("审查员-a");
      expect(parseRoomProjectKey("env-local:proj-42")).toEqual({
        environmentId: "env-local",
        projectId: "proj-42",
      });
      expect(parseRoomProjectKey("invalid")).toBeNull();
      expect(clampGroupRoomMaxRounds(Number.NaN)).toBe(GROUP_ROOM_DEFAULT_ROUNDS);
      expect(clampGroupRoomMaxRounds(-5)).toBe(1);
      expect(clampGroupRoomMaxRounds(100)).toBe(GROUP_ROOM_MAX_ROUNDS);
    });
  });

  describe("@mention resolution", () => {
    const participants = [
      { id: "p1", name: "Claude 架构师", handle: "claude" },
      { id: "p2", name: "Codex", handle: "codex" },
      { id: "p3", name: "Gemini", handle: "gemini" },
    ] as const;

    it("resolves single and multiple @handle mentions in order without duplicates", () => {
      const single = resolveMentionedParticipants("@codex 帮我看下这个性能瓶颈", participants);
      expect(single.map((p) => p.id)).toEqual(["p2"]);

      const multi = resolveMentionedParticipants(
        "先请 @Gemini 提思路，再让 @CLAUDE 补充，最后 @gemini 复核",
        participants,
      );
      expect(multi.map((p) => p.id)).toEqual(["p3", "p1"]);
    });

    it("resolves @member-name including spaces and CJK names", () => {
      const matched = resolveMentionedParticipants(
        "请 @Claude 架构师 评估这个方案的风险",
        participants,
      );
      expect(matched.map((p) => p.id)).toEqual(["p1"]);
    });

    it("resolves @all / @所有人 to all participants", () => {
      expect(
        resolveMentionedParticipants("@all 大家同时给出结论", participants).map((p) => p.id),
      ).toEqual(["p1", "p2", "p3"]);
      expect(
        resolveMentionedParticipants("请 @所有人 逐个点评", participants).map((p) => p.id),
      ).toEqual(["p1", "p2", "p3"]);
    });

    it("falls back to all participants when nobody is mentioned or email contains @", () => {
      expect(
        resolveMentionedParticipants("这版方案应该优先拆哪块？", participants).map((p) => p.id),
      ).toEqual(["p1", "p2", "p3"]);
      expect(
        resolveMentionedParticipants("联系 dev@claude.ai 核对接口", participants).map((p) => p.id),
      ).toEqual(["p1", "p2", "p3"]);
    });
  });

  describe("anti-infinite-loop round budget guardrail", () => {
    it("allows rounds strictly below maxRounds and blocks once budget is reached", () => {
      expect(canAdvanceGroupRoomRound({ currentRound: 0, maxRounds: 2, aborted: false })).toBe(
        true,
      );
      expect(canAdvanceGroupRoomRound({ currentRound: 1, maxRounds: 2, aborted: false })).toBe(
        true,
      );
      expect(canAdvanceGroupRoomRound({ currentRound: 2, maxRounds: 2, aborted: false })).toBe(
        false,
      );
    });

    it("enforces hard ceiling of 6 rounds even if maxRounds is tampered above 6", () => {
      expect(canAdvanceGroupRoomRound({ currentRound: 5, maxRounds: 50, aborted: false })).toBe(
        true,
      );
      expect(canAdvanceGroupRoomRound({ currentRound: 6, maxRounds: 50, aborted: false })).toBe(
        false,
      );
    });

    it("immediately locks further rounds when aborted is true or inputs are invalid", () => {
      expect(canAdvanceGroupRoomRound({ currentRound: 0, maxRounds: 2, aborted: true })).toBe(
        false,
      );
      expect(canAdvanceGroupRoomRound({ currentRound: -1, maxRounds: 2, aborted: false })).toBe(
        false,
      );
      expect(
        canAdvanceGroupRoomRound({ currentRound: Number.NaN, maxRounds: 2, aborted: false }),
      ).toBe(false);
    });
  });

  describe("cross-member context prompt assembly", () => {
    const room = {
      name: "后端架构评审",
      mode: "turn-based" as const,
      maxRounds: 2,
      participants: [
        {
          id: "p1",
          name: "Claude",
          handle: "claude",
          providerInstanceId: "claude-default",
          model: "claude-opus-4-6",
          rolePrompt: "关注系统边界与可维护性",
        },
        {
          id: "p2",
          name: "Codex",
          handle: "codex",
          providerInstanceId: "codex-default",
          model: "gpt-5-codex",
          rolePrompt: "关注实现细节与性能瓶颈",
        },
      ],
    };

    it("injects recent peer responses so the next participant can challenge and refine them", () => {
      const prompt = buildRoomTurnPrompt({
        room,
        participant: room.participants[1]!,
        userMessage: "缓存层要不要上 Redis？",
        recentTranscript: [
          {
            role: "assistant",
            participantId: "p1",
            authorName: "Claude",
            handle: "claude",
            model: "claude-opus-4-6",
            text: "单机部署阶段先用内存 LRU，引入 Redis 会增加运维复杂度。",
            round: 1,
            status: "done",
          },
          {
            role: "assistant",
            participantId: "p2",
            authorName: "Codex",
            handle: "codex",
            model: "gpt-5-codex",
            text: "这个报错占位不应进入上下文",
            round: 1,
            status: "error",
          },
        ],
        round: 2,
        locale: "zh-CN",
      });

      expect(prompt).toContain("后端架构评审");
      expect(prompt).toContain("第 2/2 轮");
      expect(prompt).toContain("Codex（@codex");
      expect(prompt).toContain("关注实现细节与性能瓶颈");
      expect(prompt).toContain("Claude (@claude): 单机部署阶段先用内存 LRU");
      expect(prompt).not.toContain("这个报错占位不应进入上下文");
      expect(prompt).toContain("回应、补充或直接质疑其他成员");
      expect(prompt).toContain("最后一轮");
    });

    it("matches every participant sharing the same @name or @handle", () => {
      const members = [
        { id: "m1", name: "审查员", handle: "reviewer" },
        { id: "m2", name: "审查员", handle: "reviewer" },
        { id: "m3", name: "架构师", handle: "architect" },
      ];
      expect(resolveMentionedParticipants("@reviewer 请检查", members).map((m) => m.id)).toEqual([
        "m1",
        "m2",
      ]);
      expect(resolveMentionedParticipants("@审查员 请检查", members).map((m) => m.id)).toEqual([
        "m1",
        "m2",
      ]);
    });

    it("collects only orphaned participant thread refs when deleting a room", () => {
      const roomA = createGroupRoom({
        name: "Room A",
        projectKey: "env-1:proj-1",
        mode: "parallel",
      })!;
      const roomB = createGroupRoom({
        name: "Room B",
        projectKey: "env-1:proj-1",
        mode: "parallel",
      })!;
      const pA1 = addGroupRoomParticipant(roomA.id, {
        name: "Solo",
        handle: "solo",
        providerInstanceId: "claude",
        model: "claude-opus",
      })!;
      const pA2 = addGroupRoomParticipant(roomA.id, {
        name: "Shared",
        handle: "shared",
        providerInstanceId: "codex",
        model: "gpt-6",
      })!;
      const pB1 = addGroupRoomParticipant(roomB.id, {
        name: "Shared B",
        handle: "shared",
        providerInstanceId: "codex",
        model: "gpt-6",
      })!;
      bindGroupRoomParticipantThread(roomA.id, pA1.id, {
        environmentId: "env-1",
        threadId: "thread-solo",
      });
      bindGroupRoomParticipantThread(roomA.id, pA2.id, {
        environmentId: "env-1",
        threadId: "thread-shared",
      });
      bindGroupRoomParticipantThread(roomB.id, pB1.id, {
        environmentId: "env-1",
        threadId: "thread-shared",
      });

      const orphaned = collectOrphanedGroupRoomThreadRefs(getGroupRoomsSnapshot().rooms, roomA.id);
      expect(orphaned).toEqual([{ environmentId: "env-1", threadId: "thread-solo" }]);
    });
  });
});
