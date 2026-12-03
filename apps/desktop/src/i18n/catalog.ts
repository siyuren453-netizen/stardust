const zh = {
  "stardust.startup.lock.title": "微光无法启动",
  "stardust.startup.lock.message":
    "微光无法锁定数据目录，也未能联系到已打开的微光窗口。请关闭残留的微光进程，确认数据目录可写后再试。",
  "stardust.startup.migration.message":
    "暂时无法载入旧会话，原数据已保留。下次打开微光时会自动重试。",
};

const en = {
  "stardust.startup.lock.title": "Glimmer could not start",
  "stardust.startup.lock.message":
    "Glimmer could not lock its data folder or reach an existing Glimmer window. Close any Glimmer processes, check that you can write to the data folder, and try again.",
  "stardust.startup.migration.message":
    "Glimmer could not load your previous conversations. Your original data is preserved. Glimmer will retry automatically the next time it opens.",
};

function startupCatalog(languages: readonly string[]) {
  return /^zh(?:[-_]|$)/i.test(languages[0] ?? "") ? zh : en;
}

export function startupLockCopy(languages: readonly string[]) {
  const catalog = startupCatalog(languages);
  return {
    title: catalog["stardust.startup.lock.title"],
    message: catalog["stardust.startup.lock.message"],
  };
}

export function startupMigrationCopy(languages: readonly string[]) {
  const catalog = startupCatalog(languages);
  return {
    title: catalog["stardust.startup.lock.title"],
    message: catalog["stardust.startup.migration.message"],
  };
}
