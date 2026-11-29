"use client";

import { ComponentType } from "react";
import { HashRing, QuorumSim, TokenBucket, LoadBalancerSim, KafkaSim, SagaSim, RaftSim, AvailabilityCalc, EstimateCalc } from "./distributed";
import { SolidExplorer, ContextBuilder, DbPicker } from "./design";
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
};
