"use client";

import { ComponentType } from "react";
import { HashRing, QuorumSim, TokenBucket, LoadBalancerSim, KafkaSim, SagaSim, RaftSim, AvailabilityCalc, EstimateCalc } from "./distributed";
import { SolidExplorer, ContextBuilder, DbPicker } from "./design";
import { KafkaPlayground } from "../playground/Kafka";
import { RedisPlayground } from "../playground/Redis";
import { CassandraPlayground } from "../playground/Cassandra";
import { DynamoPlayground } from "../playground/Dynamo";
import { PostgresPlayground } from "../playground/Postgres";
import { ElasticPlayground } from "../playground/Elastic";
import { ZooKeeperPlayground } from "../playground/ZooKeeper";
import { FlinkPlayground } from "../playground/Flink";
import { TemporalPlayground } from "../playground/Temporal";
import { GatewayPlayground } from "../playground/Gateway";
import { CdcPlayground } from "../playground/Cdc";
import { VectorPlayground } from "../playground/Vector";
import { SketchPlayground } from "../playground/Sketches";
import { GeoPlayground } from "../playground/Geo";
import { DiscoveryPlayground } from "../playground/Discovery";
import { ConnectorPlayground } from "../playground/Connector";
import { CustomerEnvPlayground } from "../playground/CustomerEnv";
import { RolloutPlayground } from "../playground/Rollout";
import { RealtimeSim } from "./patterns";
import { LiveStreamPlayground } from "../playground/LiveStream";
import { MigrationPlayground } from "../playground/Migration";
import { LbLayers, CacheCompare, StorageCompare, QueueLogCompare, ApiCompare, FanoutCompare, TxnCompare, IdGenCompare } from "./compare";
import { IdGenPlayground } from "../playground/IdGen";
import { ChatPlayground } from "../playground/Chat";
import { RidePlayground } from "../playground/Ride";
import { TicketPlayground } from "../playground/Ticket";
import { PayPlayground } from "../playground/Pay";
import { FeedPlayground } from "../playground/Feed";
import { NotifyPlayground } from "../playground/Notify";
import { TypeaheadPlayground } from "../playground/Typeahead";
import { CrawlerPlayground } from "../playground/Crawler";
import { SchedulerPlayground } from "../playground/Scheduler";
import { DrivePlayground } from "../playground/Drive";
import { TopKPlayground } from "../playground/TopK";
import { AdClickPlayground } from "../playground/AdClick";
import { CollabPlayground } from "../playground/Collab";
import { VideoPlayground } from "../playground/Video";
import { LivePlayground } from "../playground/Live";
import { PlacesPlayground } from "../playground/Places";
import { AssistantPlayground } from "../playground/Assistant";
import { MonitorPlayground } from "../playground/Monitor";
import { SchemaPlayground } from "../playground/Schema";
import { ReshardPlayground } from "../playground/Reshard";
import { StranglerPlayground } from "../playground/Strangler";
import { EnginePlayground } from "../playground/Engine";
import { PlannerPlayground } from "../playground/Planner";
import { ObjStorePlayground } from "../playground/ObjStore";
import { PercentilesPlayground } from "../playground/Percentiles";
import { GeofencePlayground } from "../playground/Geofence";
import { GossipPlayground } from "../playground/Gossip";
import { DataModelPlayground } from "../playground/DataModel";
import { BackupsPlayground } from "../playground/Backups";
import { RetriesPlayground } from "../playground/Retries";
import { ImageCdnPlayground } from "../playground/ImageCdn";
import { SearchPlayground } from "../playground/Search";
import { FlashPlayground } from "../playground/Flash";
import { PhotosPlayground } from "../playground/Photos";
import { SqlToMongo } from "./sqlToMongo";
import { LruSim, DebtSim, GpuMemCalc, AttentionViz, VectorSearch, LlmCostCalc, PrecisionRecall } from "./ai";

export const WIDGETS: Record<string, { label: string; C: ComponentType }> = {
  ring: { label: "Consistent hashing ring", C: HashRing },
  quorum: { label: "Quorum simulator", C: QuorumSim },
  bucket: { label: "Token bucket", C: TokenBucket },
  lb: { label: "Load balancer race", C: LoadBalancerSim },
  kafka: { label: "Partitions & consumers", C: KafkaSim },
  saga: { label: "Saga runner", C: SagaSim },
  raft: { label: "Raft election", C: RaftSim },
  availability: { label: "Availability math", C: AvailabilityCalc },
  estimate: { label: "Capacity calculator", C: EstimateCalc },
  lru: { label: "LRU simulator", C: LruSim },
  debts: { label: "Debt simplifier", C: DebtSim },
  gpu: { label: "GPU memory calculator", C: GpuMemCalc },
  attention: { label: "Attention explorer", C: AttentionViz },
  vectors: { label: "Embedding space", C: VectorSearch },
  cost: { label: "LLM cost calculator", C: LlmCostCalc },
  pr: { label: "Precision vs recall", C: PrecisionRecall },
  solid: { label: "SOLID: before / after", C: SolidExplorer },
  context: { label: "Context window builder", C: ContextBuilder },
  dbpick: { label: "Database picker", C: DbPicker },
  "kafka-pg": { label: "Kafka playground", C: KafkaPlayground },
  "redis-pg": { label: "Redis playground", C: RedisPlayground },
  "cassandra-pg": { label: "Cassandra playground", C: CassandraPlayground },
  "dynamo-pg": { label: "DynamoDB playground", C: DynamoPlayground },
  "postgres-pg": { label: "Postgres transaction lab", C: PostgresPlayground },
  "elastic-pg": { label: "Elasticsearch playground", C: ElasticPlayground },
  "zk-pg": { label: "Coordination playground", C: ZooKeeperPlayground },
  "flink-pg": { label: "Flink playground", C: FlinkPlayground },
  "temporal-pg": { label: "Workflow playground", C: TemporalPlayground },
  "gateway-pg": { label: "Gateway playground", C: GatewayPlayground },
  "cdc-pg": { label: "CDC playground", C: CdcPlayground },
  "vector-pg": { label: "Vector search playground", C: VectorPlayground },
  "sketch-pg": { label: "Sketches playground", C: SketchPlayground },
  "geo-pg": { label: "Geo search playground", C: GeoPlayground },
  realtime: { label: "Polling vs push", C: RealtimeSim },
  "live-pg": { label: "Match-day spike playground", C: LiveStreamPlayground },
  "mig-pg": { label: "Migration playground", C: MigrationPlayground },
  "cmp-l4l7": { label: "L4 vs L7", C: LbLayers },
  "cmp-cache": { label: "Cache strategies compared", C: CacheCompare },
  "cmp-storage": { label: "B-tree vs LSM", C: StorageCompare },
  "cmp-queue-log": { label: "Queue vs log", C: QueueLogCompare },
  "cmp-api": { label: "REST vs GraphQL vs gRPC", C: ApiCompare },
  "cmp-fanout": { label: "Push vs pull feeds", C: FanoutCompare },
  "cmp-txn": { label: "2PC vs saga", C: TxnCompare },
  "cmp-sql-mongo": { label: "MySQL rows → MongoDB documents", C: SqlToMongo },
  "idgen-pg": { label: "ID allocation playground", C: IdGenPlayground },
  "cmp-idgen": { label: "ID generation compared", C: IdGenCompare },
  "chat-pg": { label: "Message delivery playground", C: ChatPlayground },
  "ride-pg": { label: "Dispatch playground", C: RidePlayground },
  "ticket-pg": { label: "Seat contention playground", C: TicketPlayground },
  "pay-pg": { label: "Payments playground", C: PayPlayground },
  "feed-pg": { label: "Feed playground", C: FeedPlayground },
  "notify-pg": { label: "Notifications playground", C: NotifyPlayground },
  "typeahead-pg": { label: "Typeahead playground", C: TypeaheadPlayground },
  "crawler-pg": { label: "Crawler playground", C: CrawlerPlayground },
  "sched-pg": { label: "Scheduler playground", C: SchedulerPlayground },
  "drive-pg": { label: "File sync playground", C: DrivePlayground },
  "discovery-pg": { label: "Discovery call playground", C: DiscoveryPlayground },
  "connector-pg": { label: "Connector playground", C: ConnectorPlayground },
  "customerenv-pg": { label: "Customer environment playground", C: CustomerEnvPlayground },
  "rollout-pg": { label: "Pilot rollout playground", C: RolloutPlayground },
  "objstore-pg": { label: "Object storage playground", C: ObjStorePlayground },
  "pct-pg": { label: "Percentiles & sampling playground", C: PercentilesPlayground },
  "geofence-pg": { label: "Geofencing playground", C: GeofencePlayground },
  "gossip-pg": { label: "Gossip & DHT playground", C: GossipPlayground },
  "datamodel-pg": { label: "Data modelling playground", C: DataModelPlayground },
  "backups-pg": { label: "Backup & restore playground", C: BackupsPlayground },
  "retries-pg": { label: "Retry & backpressure playground", C: RetriesPlayground },
  "imagecdn-pg": { label: "Image CDN playground", C: ImageCdnPlayground },
  "search-pg": { label: "Search cluster playground", C: SearchPlayground },
  "flash-pg": { label: "Flash sale playground", C: FlashPlayground },
  "photos-pg": { label: "Photo pipeline playground", C: PhotosPlayground },
  "topk-pg": { label: "Top-K playground", C: TopKPlayground },
  "adclick-pg": { label: "Click aggregation playground", C: AdClickPlayground },
  "collab-pg": { label: "Collaboration playground", C: CollabPlayground },
  "video-pg": { label: "Streaming playground", C: VideoPlayground },
  "comments-pg": { label: "Live comments playground", C: LivePlayground },
  "places-pg": { label: "Nearby search playground", C: PlacesPlayground },
  "assistant-pg": { label: "Chat assistant playground", C: AssistantPlayground },
  "monitor-pg": { label: "Metrics playground", C: MonitorPlayground },
  "schema-pg": { label: "Schema change playground", C: SchemaPlayground },
  "reshard-pg": { label: "Resharding playground", C: ReshardPlayground },
  "strangler-pg": { label: "Service extraction playground", C: StranglerPlayground },
  "engine-pg": { label: "Storage engine playground", C: EnginePlayground },
  "planner-pg": { label: "Query planner playground", C: PlannerPlayground },
};
