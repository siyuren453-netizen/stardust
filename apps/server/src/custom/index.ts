import * as Events from "./customEventsRoute.ts";
import * as Layer from "effect/Layer";
import * as RetentionMaintenance from "./retentionMaintenance.ts";
import * as CustomJsonBodyLimit from "./customJsonBodyLimit.ts";
import * as BarkPushRoute from "./barkPushRoute.ts";
import * as BarkPushService from "./barkPushService.ts";
import * as BuildCommandObserver from "./buildCommandObserver.ts";
import * as BuildProgressRoute from "./buildProgressRoute.ts";
import * as BuildProgressService from "./buildProgressService.ts";
import * as CustomApiBalanceRoute from "./customApiBalanceRoute.ts";
import * as CustomApiBridgeRoute from "./customApiBridgeRoute.ts";
import * as CustomApiScanRoute from "./customApiScanRoute.ts";
import * as FileTransferRoute from "./fileTransferRoute.ts";
import * as FileTransferService from "./fileTransferService.ts";
import * as GroupRoomsRoute from "./groupRoomsRoute.ts";
import * as GroupRoomsService from "./groupRoomsService.ts";
import * as HeavyLoadQueueRoute from "./heavyLoadQueueRoute.ts";
import * as HeavyLoadQueueService from "./heavyLoadQueueService.ts";
import * as PeerThreadDispatchRoute from "./peerThreadDispatchRoute.ts";
import * as PeerThreadDispatchService from "./peerThreadDispatchService.ts";
import * as PersonalSyncRoute from "./personalSyncRoute.ts";
import * as PersonalSyncService from "./personalSyncService.ts";
import * as ProfileSubRoute from "./profileSubRoute.ts";
import * as SessionDataRoute from "./sessionDataRoute.ts";
import * as SessionDataService from "./sessionDataService.ts";
import * as SystemMetricsRoute from "./systemMetricsRoute.ts";
import * as SystemMetricsService from "./systemMetricsService.ts";
import * as SubagentArchiveRoute from "./subagentArchiveRoute.ts";
import * as SubagentStatusRoute from "./subagentStatusRoute.ts";
import * as SwarmBoardRoute from "./swarmBoardRoute.ts";
import * as SwarmNativeRoute from "./swarmNativeRoute.ts";
import * as ThoughtTranslateRoute from "./thoughtTranslateRoute.ts";
import * as WebPushRoute from "./webPushRoute.ts";
import * as WebPushService from "./webPushService.ts";

export const customRoutes = Layer.mergeAll(
  Events.layer,
  CustomApiBalanceRoute.layerCustomApiBalanceRoute,
  CustomApiBridgeRoute.layerCustomApiBridgeRoute,
  CustomApiScanRoute.layerCustomApiScanRoute,
  SessionDataRoute.layerSessionDataRoute,
  SubagentArchiveRoute.layerSubagentArchiveRoute,
  SubagentStatusRoute.layerSubagentStatusRoute,
  SwarmBoardRoute.layerSwarmBoardRoute,
  SwarmNativeRoute.layerSwarmNativeRoute,
  ThoughtTranslateRoute.layerThoughtTranslateRoute,
  WebPushRoute.layerWebPushRoute,
  BarkPushRoute.layerBarkPushRoute,
  BuildProgressRoute.layer,
  FileTransferRoute.layerFileTransferRoute,
  GroupRoomsRoute.layer,
  HeavyLoadQueueRoute.layerHeavyLoadQueueRoute,
  PeerThreadDispatchRoute.layerPeerThreadDispatchRoute,
  PersonalSyncRoute.layerPersonalSyncRoute,
  ProfileSubRoute.layerProfileSubRoute,
  SystemMetricsRoute.layerSystemMetricsRoute,
).pipe(Layer.provide(CustomJsonBodyLimit.layer));

export const customServicesLayer = Layer.mergeAll(
  WebPushService.layer,
  BuildProgressService.layer,
  FileTransferService.layer,
  GroupRoomsService.layer,
  HeavyLoadQueueService.layer,
  PersonalSyncService.layer,
  SystemMetricsService.layer,
).pipe(Layer.provideMerge(BarkPushService.layer));
export const dispatchLayer = PeerThreadDispatchService.layer;
export const retentionLayer = RetentionMaintenance.layer;
export const observersLayer = Layer.mergeAll(
  WebPushService.layerMilestoneDispatcher,
  BarkPushService.layerMilestoneDispatcher,
  PeerThreadDispatchService.layerWakeRecovery,
  BuildCommandObserver.layer,
  SessionDataService.layerSessionDataPrewarm,
);
