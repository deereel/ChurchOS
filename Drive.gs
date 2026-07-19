function createChurchFolderStructure(churchName) {
  const root = DriveApp.getFolderById(CONFIG.ROOT_FOLDER_ID);

  let churchesFolder = getOrCreateSubfolder(root, "Churches");
  const churchFolder = churchesFolder.createFolder(churchName + "_" + generateId());

  const subfolders = ["Members/Photos", "Sermons", "Bible", "Reports", "Documents"];
  const folderIds = {};

  subfolders.forEach(path => {
    const parts = path.split("/");
    let parent = churchFolder;
    parts.forEach(part => {
      parent = getOrCreateSubfolder(parent, part);
    });
    folderIds[path] = parent.getId();
  });

  return {
    rootFolderId: churchFolder.getId(),
    subfolders: folderIds
  };
}

function getOrCreateSubfolder(parentFolder, name) {
  const existing = parentFolder.getFoldersByName(name);
  if (existing.hasNext()) return existing.next();
  return parentFolder.createFolder(name);
}
