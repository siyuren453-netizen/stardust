import * as RuntimeRoute from "./botGroupRuntimeRoute.ts";
import * as Runtime from "./botGroupRuntimeService.ts";
import * as Events from "./customEventsRoute.ts";
import * as Layer from "effect/Layer";
import { HttpRouter } from "effect/http";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as RetentionMaintenance from "./retentionMaintenance.ts";
import * as CustomJsonBodyLimit from "./customJsonBodyLimit.ts";
import * as BarkPushRoute from "./barkPushRoute.ts";
import * as BarkPushService from "./barkPushService.ts";
import * as BotHomeRoute from "./botHomeRoute.ts";
import * as BotHomeService from "./botHomeService.ts";
import * as BotImportService from "./botImportService.ts";
import * as BuildCommandObserver from "./buildCommandObserver.ts";
import * as BuildProgressRoute from "./buildProgressRoute.ts";
import * as BuildProgressService from "./buildProgressService.ts";
import * as CustomApiBalanceRoute from "./customApiBalanceRoute.ts";
import * as CustomApiBridgeRoute from "./customApiBridgeRoute.ts";
import * as CustomApiScanRoute from "./customApiScanRoute.ts";
import * as AiGuardRoute from "./aiGuardRoute.ts";
import * as MailButlerRoute from "./mailButlerRoute.ts";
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
import * as PhoneControlBrokerService from "./phoneControlBrokerService.ts";
import * as PhoneControlRoute from "./phoneControlRoute.ts";
import * as ProfileSubRoute from "./profileSubRoute.ts";
import * as SessionDataRoute from "./sessionDataRoute.ts";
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
  BotHomeRoute.layer.pipe(HttpRouter.provideRequest(ProjectionStore.layer)),
  BuildProgressRoute.layer,
  AiGuardRoute.layer,
  MailButlerRoute.layer,
  FileTransferRoute.layerFileTransferRoute,
  GroupRoomsRoute.layer.pipe(HttpRouter.provideRequest(Runtime.clientEditsLayer)),
  RuntimeRoute.layer,
  HeavyLoadQueueRoute.layerHeavyLoadQueueRoute,
  PeerThreadDispatchRoute.layerPeerThreadDispatchRoute,
  PersonalSyncRoute.layerPersonalSyncRoute,
  PhoneControlRoute.layerPhoneControlRoute,
  ProfileSubRoute.layerProfileSubRoute,
  SystemMetricsRoute.layerSystemMetricsRoute,
).pipe(Layer.provide(CustomJsonBodyLimit.layer));

export const customServicesLayer = Layer.mergeAll(
  AiGuardRoute.scheduler,
  WebPushService.layer,
  BuildProgressService.layer,
  FileTransferService.layer,
  GroupRoomsService.layer,
  HeavyLoadQueueService.layer,
  PersonalSyncService.layer,
  PhoneControlBrokerService.PhoneControlBrokerServiceLive,
  SystemMetricsService.layer,
  BotImportService.layer.pipe(Layer.provideMerge(BotHomeService.layer)),
).pipe(Layer.provideMerge(BarkPushService.layer));
export const botGroupRuntimeLayer = Runtime.layer.pipe(Layer.provide(Runtime.driverLayer));
export const dispatchLayer = PeerThreadDispatchService.layer;
export const botHomeLayer = BotHomeService.layer;
export const retentionLayer = RetentionMaintenance.layer;
export const observersLayer = Layer.mergeAll(
  WebPushService.layerMilestoneDispatcher,
  BarkPushService.layerMilestoneDispatcher,
  PeerThreadDispatchService.layerWakeRecovery,
  BuildCommandObserver.layer,
);
