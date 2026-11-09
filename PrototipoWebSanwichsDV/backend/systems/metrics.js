// Medidas privadas acumuladas; no incluyen solicitudes, sesiones ni datos del negocio.
export function processMetrics() {
  const memory=process.memoryUsage(),cpu=process.cpuUsage();
  return {pid:process.pid,rssBytes:memory.rss,heapUsedBytes:memory.heapUsed,cpuUserMicros:cpu.user,cpuSystemMicros:cpu.system};
}
