function getBibleIndex() {
  const root = DriveApp.getFolderById(CONFIG.BIBLE_FOLDER_ID);
  const files = root.getFilesByName("index.json");
  if (!files.hasNext()) throw new Error("Bible index.json not found in the Bible folder.");
  return JSON.parse(files.next().getBlob().getDataAsString());
}

function getTranslationFolder(translationCode) {
  const root = DriveApp.getFolderById(CONFIG.BIBLE_FOLDER_ID);
  const folders = root.getFoldersByName(translationCode);
  if (!folders.hasNext()) throw new Error("Translation not found: " + translationCode);
  return folders.next();
}

function getBibleChapter(translationCode, bookName, chapterNum) {
  const translationFolder = getTranslationFolder(translationCode);

  const bookFolders = translationFolder.getFoldersByName(bookName);
  if (!bookFolders.hasNext()) throw new Error(bookName + " is not available in " + translationCode + ".");
  const bookFolder = bookFolders.next();

  const chapterFiles = bookFolder.getFilesByName("Chapter" + chapterNum + ".json");
  if (!chapterFiles.hasNext()) throw new Error(bookName + " chapter " + chapterNum + " not found in " + translationCode + ".");

  const chapterData = JSON.parse(chapterFiles.next().getBlob().getDataAsString());

  const verseNumbers = Object.keys(chapterData.verses).map(n => parseInt(n, 10)).sort((a, b) => a - b);
  const verses = verseNumbers.map(n => {
    const v = chapterData.verses[String(n)];
    return { verse: n, text: v.text, reference: v.reference, id: v.id };
  });

  return {
    book: chapterData.book,
    translation: chapterData.translation,
    language: chapterData.language,
    chapter: chapterData.chapter,
    verses: verses
  };
}

// ---------- Search ----------

function getSearchIndex(translationCode) {
  const folder = getTranslationFolder(translationCode);
  const files = folder.getFilesByName("search_index.json");
  if (!files.hasNext()) throw new Error("Search index not found for " + translationCode);
  return JSON.parse(files.next().getBlob().getDataAsString());
}

function parseVerseId(id) {
  // e.g. KJV_GEN_001_001 -> translation, bookCode, chapter, verse
  const parts = id.split("_");
  return { translation: parts[0], bookCode: parts[1], chapter: parseInt(parts[2], 10), verse: parseInt(parts[3], 10) };
}

function searchBible(translationCode, query) {
  const index = getSearchIndex(translationCode);
  const bibleIndex = getBibleIndex();
  const bookByCode = {};
  bibleIndex.books.forEach(b => { bookByCode[b.code] = b.name; });

  const words = query.toLowerCase().split(/\s+/).filter(w => w.length > 1);
  if (words.length === 0) return [];

  const idSets = words.map(w => new Set(index[w] || []));
  let resultIds = idSets[0];
  for (let i = 1; i < idSets.length; i++) {
    resultIds = new Set([...resultIds].filter(x => idSets[i].has(x)));
  }

  const idsArray = [...resultIds].slice(0, 30); // cap results to keep this fast
  const chapterCache = {};
  const results = [];

  idsArray.forEach(id => {
    const parsed = parseVerseId(id);
    const bookName = bookByCode[parsed.bookCode];
    if (!bookName) return;

    const cacheKey = bookName + "_" + parsed.chapter;
    if (!(cacheKey in chapterCache)) {
      try {
        chapterCache[cacheKey] = getBibleChapter(translationCode, bookName, parsed.chapter);
      } catch (e) {
        chapterCache[cacheKey] = null;
      }
    }
    const chapterData = chapterCache[cacheKey];
    if (!chapterData) return;

    const verseObj = chapterData.verses.find(v => v.verse === parsed.verse);
    if (!verseObj) return;

    results.push({
      book: bookName,
      chapter: parsed.chapter,
      verse: parsed.verse,
      reference: verseObj.reference,
      text: verseObj.text,
      verseId: id
    });
  });

  return results;
}


/**
 * Reads every chapter of a single book and returns it as one object:
 * { bookName, chapters: { chapterNum: {...} } }.
 * Used by the client to prefetch a translation book-by-book (66 small
 * calls) instead of one giant call that risks the 6-minute Apps Script
 * execution limit.
 */
function getFullBibleBook(translationCode, bookName) {
  const translationFolder = getTranslationFolder(translationCode);
  const bookFolders = translationFolder.getFoldersByName(bookName);
  if (!bookFolders.hasNext()) throw new Error(bookName + " not found in " + translationCode + ".");
  const bookFolder = bookFolders.next();

  const chapters = {};
  const files = bookFolder.getFiles();
  while (files.hasNext()) {
    const file = files.next();
    const match = file.getName().match(/^Chapter(\d+)\.json$/);
    if (!match) continue;

    const chapterNum = parseInt(match[1], 10);
    const chapterData = JSON.parse(file.getBlob().getDataAsString());

    const verseNumbers = Object.keys(chapterData.verses).map(n => parseInt(n, 10)).sort((a, b) => a - b);
    const verses = verseNumbers.map(n => {
      const v = chapterData.verses[String(n)];
      return { verse: n, text: v.text, reference: v.reference, id: v.id };
    });

    chapters[chapterNum] = {
      book: chapterData.book,
      translation: chapterData.translation,
      language: chapterData.language,
      chapter: chapterData.chapter,
      verses: verses
    };
  }

  return { bookName: bookName, chapters: chapters };
}


// ---------- Notes ----------

const BIBLE_NOTE_HEADERS = ["NoteID", "OwnerId", "VerseId", "Reference", "Note", "CreatedAt"];

function addBibleNote(churchId, ownerId, verseId, reference, noteText) {
  if (!noteText || !noteText.trim()) return apiResponse(false, null, "Note text is required.");
  const sheet = getOrInitChurchSheet(churchId, "BibleNotes", BIBLE_NOTE_HEADERS);
  const noteId = generateId("note");
  appendRowObject(sheet, BIBLE_NOTE_HEADERS, {
    NoteID: noteId, OwnerId: ownerId, VerseId: verseId, Reference: reference,
    Note: noteText, CreatedAt: new Date().toISOString()
  });
  return apiResponse(true, { noteId: noteId });
}

function getBibleNotes(churchId, ownerId) {
  const sheet = getOrInitChurchSheet(churchId, "BibleNotes", BIBLE_NOTE_HEADERS);
  return sheetToObjects(sheet)
    .filter(n => n.OwnerId === ownerId)
    .sort((a, b) => b.CreatedAt.localeCompare(a.CreatedAt));
}

function deleteBibleNote(churchId, ownerId, noteId) {
  const sheet = getOrInitChurchSheet(churchId, "BibleNotes", BIBLE_NOTE_HEADERS);
  const rows = sheetToObjects(sheet);
  const note = rows.find(n => n.NoteID === noteId && n.OwnerId === ownerId);
  if (!note) return apiResponse(false, null, "Note not found.");
  sheet.deleteRow(note._row);
  return apiResponse(true);
}

// ---------- Highlights ----------

const BIBLE_HIGHLIGHT_HEADERS = ["HighlightID", "OwnerId", "VerseId", "Reference", "Color", "CreatedAt"];

function setBibleHighlight(churchId, ownerId, verseId, reference, color) {
  const sheet = getOrInitChurchSheet(churchId, "BibleHighlights", BIBLE_HIGHLIGHT_HEADERS);
  const rows = sheetToObjects(sheet);
  const existing = rows.find(h => h.OwnerId === ownerId && h.VerseId === verseId);

  if (existing) {
    updateRowByField(sheet, BIBLE_HIGHLIGHT_HEADERS, "HighlightID", existing.HighlightID, { Color: color });
    return apiResponse(true, { highlightId: existing.HighlightID });
  }

  const highlightId = generateId("hl");
  appendRowObject(sheet, BIBLE_HIGHLIGHT_HEADERS, {
    HighlightID: highlightId, OwnerId: ownerId, VerseId: verseId, Reference: reference,
    Color: color, CreatedAt: new Date().toISOString()
  });
  return apiResponse(true, { highlightId: highlightId });
}

function getBibleHighlights(churchId, ownerId) {
  const sheet = getOrInitChurchSheet(churchId, "BibleHighlights", BIBLE_HIGHLIGHT_HEADERS);
  return sheetToObjects(sheet).filter(h => h.OwnerId === ownerId);
}

function removeBibleHighlight(churchId, ownerId, verseId) {
  const sheet = getOrInitChurchSheet(churchId, "BibleHighlights", BIBLE_HIGHLIGHT_HEADERS);
  const rows = sheetToObjects(sheet);
  const existing = rows.find(h => h.OwnerId === ownerId && h.VerseId === verseId);
  if (!existing) return apiResponse(false, null, "Highlight not found.");
  sheet.deleteRow(existing._row);
  return apiResponse(true);
}

// ---------- Bookmarks ----------

const BIBLE_BOOKMARK_HEADERS = ["BookmarkID", "OwnerId", "VerseId", "Reference", "CreatedAt"];

function toggleBibleBookmark(churchId, ownerId, verseId, reference) {
  const sheet = getOrInitChurchSheet(churchId, "BibleBookmarks", BIBLE_BOOKMARK_HEADERS);
  const rows = sheetToObjects(sheet);
  const existing = rows.find(b => b.OwnerId === ownerId && b.VerseId === verseId);

  if (existing) {
    sheet.deleteRow(existing._row);
    return apiResponse(true, { bookmarked: false });
  }

  const bookmarkId = generateId("bm");
  appendRowObject(sheet, BIBLE_BOOKMARK_HEADERS, {
    BookmarkID: bookmarkId, OwnerId: ownerId, VerseId: verseId, Reference: reference,
    CreatedAt: new Date().toISOString()
  });
  return apiResponse(true, { bookmarked: true });
}

function getBibleBookmarks(churchId, ownerId) {
  const sheet = getOrInitChurchSheet(churchId, "BibleBookmarks", BIBLE_BOOKMARK_HEADERS);
  return sheetToObjects(sheet)
    .filter(b => b.OwnerId === ownerId)
    .sort((a, b) => b.CreatedAt.localeCompare(a.CreatedAt));
}