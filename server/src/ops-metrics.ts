/**
 * 服务器运维监控与运行日志模块：
 * - 汇总进程 Uptime、CPU 负载、内存、LMDB 磁盘占用与业务键统计、并发审核队列与 SSE 连接数；
 * - 维护最近 120 条脱敏结构化运维事件日志，便于管理员在后台直观排查问题。
 */
import os from 'node:os';
import { collectDbInventory, type DbInventoryStats } from './db';

export interface OpsLogEntry {
  at: number;
  level: 'info' | 'warn' | 'error';
  scope: string;
  message: string;
}

export interface OpsRuntimeSnapshot {
  serverTime: number;
  startedAt: number;
  uptimeSeconds: number;
  nodeVersion: string;
  platform: string;
  arch: string;
  cpuCount: number;
  loadAvg: number[];
  memory: {
    processRssBytes: number;
    processHeapUsedBytes: number;
    processHeapTotalBytes: number;
    systemTotalBytes: number;
    systemFreeBytes: number;
  };
  queues: {
    reviewInFlight: number;
    officialInFlight: number;
    publicSseClients: number;
    adminSseClients: number;
  };
  database: DbInventoryStats;
  recentLogs: OpsLogEntry[];
}

const MAX_OPS_LOGS = 120;
const startedAt = Date.now();
const recentLogs: OpsLogEntry[] = [];

const runtimeCounters = {
  reviewInFlight: 0,
  officialInFlight: 0,
  publicSseClients: 0,
  adminSseClients: 0,
};

export function setReviewQueueDepth(reviewInFlight: number, officialInFlight: number): void {
  runtimeCounters.reviewInFlight = reviewInFlight;
  runtimeCounters.officialInFlight = officialInFlight;
}

export function adjustSseClientCount(kind: 'public' | 'admin', delta: number): void {
  if (kind === 'public') {
    runtimeCounters.publicSseClients = Math.max(0, runtimeCounters.publicSseClients + delta);
  } else {
    runtimeCounters.adminSseClients = Math.max(0, runtimeCounters.adminSseClients + delta);
  }
}

export function pushOpsLog(level: 'info' | 'warn' | 'error', scope: string, message: string): void {
  recentLogs.unshift({
    at: Date.now(),
    level,
    scope,
    message: message.slice(0, 240),
  });
  if (recentLogs.length > MAX_OPS_LOGS) {
    recentLogs.length = MAX_OPS_LOGS;
  }
}

export function buildOpsSnapshot(): OpsRuntimeSnapshot {
  const mem = process.memoryUsage();
  return {
    serverTime: Date.now(),
    startedAt,
    uptimeSeconds: Math.floor(process.uptime()),
    nodeVersion: process.version,
    platform: process.platform,
    arch: process.arch,
    cpuCount: os.cpus().length,
    loadAvg: os.loadavg().map((n) => Number(n.toFixed(2))),
    memory: {
      processRssBytes: mem.rss,
      processHeapUsedBytes: mem.heapUsed,
      processHeapTotalBytes: mem.heapTotal,
      systemTotalBytes: os.totalmem(),
      systemFreeBytes: os.freemem(),
    },
    queues: { ...runtimeCounters },
    database: collectDbInventory(),
    recentLogs: recentLogs.slice(0, 80),
  };
}
