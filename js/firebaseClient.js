/**
 * firebaseClient.js - จัดการการเชื่อมต่อฐานข้อมูล Google Cloud Firestore (Firebase) และ LocalStorage Fallback
 */

(function(global) {
  const { DEFAULT_SCHOOL_SETTINGS, DEFAULT_PERIODS, DEFAULT_ACADEMIC_CALENDAR = {}, TEACHER_NAMES, DEFAULT_TEACHER_GRADES, INITIAL_TIMETABLES } = global.TeachData;

  function normalizeTeacherName(name) {
    if (global.TeachData && typeof global.TeachData.normalizeTeacherName === 'function') {
      return global.TeachData.normalizeTeacherName(name);
    }
    return String(name || '').trim().replace(/\s+/g, ' ');
  }

  // ฝังการตั้งค่า Firebase ของคุณโดยตรง
  const DEFAULT_FIREBASE_CONFIG = {
    apiKey: "AIzaSyAoT8TQNKazEsZfSuIdQjsSoG5Y8ZhbJ88",
    authDomain: "arrange-c24b2.firebaseapp.com",
    projectId: "arrange-c24b2",
    storageBucket: "arrange-c24b2.firebasestorage.app",
    messagingSenderId: "682784660540",
    appId: "1:682784660540:web:84523a9e97e97ca4527739",
    measurementId: "G-X0PPX6D8MS"
  };

  const STORAGE_KEYS = {
    FIREBASE_CONFIG: 'teach_firebase_config',
    SETTINGS: 'teach_school_settings',
    PERIODS: 'teach_periods',
    CALENDAR: 'teach_academic_calendar',
    TEACHERS: 'teach_teachers',
    TEACHER_GRADES: 'teach_teacher_grades',
    TIMETABLES: 'teach_timetables',
    TIMETABLES_BY_NAME: 'teach_timetables_by_name',
    SUBSTITUTIONS: 'teach_substitutions'
  };

  let firebaseApp = null;
  let firestoreDb = null;

  function getFirebaseConfig() {
    const raw = localStorage.getItem(STORAGE_KEYS.FIREBASE_CONFIG);
    if (raw) {
      try {
        return JSON.parse(raw);
      } catch (e) {}
    }
    return DEFAULT_FIREBASE_CONFIG;
  }

  function parseConfigInput(inputText) {
    if (!inputText || !inputText.trim()) return null;
    const text = inputText.trim();

    if (text.startsWith('{') && text.endsWith('}')) {
      try {
        return JSON.parse(text);
      } catch (e) {}
    }

    try {
      const match = text.match(/\{[\s\S]*\}/);
      if (match) {
        const fn = new Function(`return ${match[0]};`);
        const result = fn();
        if (result && typeof result === 'object' && result.projectId) {
          return result;
        }
      }
    } catch (e) {
      console.warn("Parse config error:", e);
    }

    return null;
  }

  function saveFirebaseConfig(config) {
    if (!config) {
      localStorage.removeItem(STORAGE_KEYS.FIREBASE_CONFIG);
      firebaseApp = null;
      firestoreDb = null;
      return;
    }

    localStorage.setItem(STORAGE_KEYS.FIREBASE_CONFIG, JSON.stringify(config));
    initFirebaseClient();
  }

  function initFirebaseClient() {
    const config = getFirebaseConfig();
    if (!config || !window.firebase) {
      firestoreDb = null;
      return null;
    }

    try {
      if (!firebase.apps.length) {
        firebaseApp = firebase.initializeApp(config);
      } else {
        firebaseApp = firebase.app();
      }
      firestoreDb = firebase.firestore();

      // ตรวจสอบและ auto-seed ข้อมูลเริ่มต้นหากใน Firebase ยังว่างอยู่
      autoSeedIfEmpty();

      return firestoreDb;
    } catch (e) {
      console.warn("Firebase init error:", e);
      firestoreDb = null;
      return null;
    }
  }

  let isAutoSeeding = false;
  async function autoSeedIfEmpty() {
    if (!firestoreDb || isAutoSeeding) return;
    try {
      const checkDoc = await firestoreDb.collection('teachers').doc('list').get();
      if (!checkDoc.exists) {
        isAutoSeeding = true;
        console.log("Firebase ยังไม่มีข้อมูลเริ่มต้น กำลังอัปโหลดให้อัตโนมัติ...");
        await seedAllDataToFirebase();
        console.log("Auto-seed สำเร็จเรียบร้อย!");
      }
    } catch (e) {
      console.warn("Auto seed check failed (อาจติด Rules หรือ offline):", e);
    } finally {
      isAutoSeeding = false;
    }
  }

  async function testFirebaseConnection(config) {
    if (!window.firebase) {
      throw new Error("Firebase SDK library ยังไม่ได้โหลดในเบราว์เซอร์");
    }

    const testAppName = 'test_app_' + Date.now();
    const tempApp = firebase.initializeApp(config, testAppName);
    const testDb = tempApp.firestore();

    try {
      await testDb.collection('settings').doc('school').get();
      await tempApp.delete();
      return true;
    } catch (err) {
      await tempApp.delete();
      throw err;
    }
  }

  // -------------------------------------------------------------
  // School Settings
  // -------------------------------------------------------------
  function cacheSchoolSettingsLocal(cleanSettings) {
    try {
      const toStore = { ...cleanSettings };
      delete toStore.rawLogoUrl;
      localStorage.setItem(STORAGE_KEYS.SETTINGS, JSON.stringify(toStore));
    } catch (err) {
      try {
        const minimalSettings = { ...cleanSettings, logoUrl: "" };
        delete minimalSettings.rawLogoUrl;
        localStorage.setItem(STORAGE_KEYS.SETTINGS, JSON.stringify(minimalSettings));
      } catch (e2) {}
    }
  }

  async function getSchoolSettings() {
    if (firestoreDb) {
      try {
        const doc = await firestoreDb.collection('settings').doc('school').get();
        if (doc.exists) {
          const data = doc.data() || {};
          delete data.rawLogoUrl;
          if (data.adminPin && String(data.adminPin).trim().length === 4) {
            try { localStorage.setItem('teach_admin_pin', String(data.adminPin).trim()); } catch (e) {}
          }
          const merged = { ...DEFAULT_SCHOOL_SETTINGS, ...data };
          cacheSchoolSettingsLocal(merged);
          return merged;
        }
      } catch (e) {
        console.warn("Firestore fetch settings error, fallback to local:", e);
      }
    }

    const local = localStorage.getItem(STORAGE_KEYS.SETTINGS);
    if (local) {
      try {
        const parsed = JSON.parse(local);
        if (parsed.rawLogoUrl) {
          delete parsed.rawLogoUrl;
          try {
            localStorage.setItem(STORAGE_KEYS.SETTINGS, JSON.stringify(parsed));
          } catch (e) {}
        }
        return { ...DEFAULT_SCHOOL_SETTINGS, ...parsed };
      } catch (e) {}
    }
    return { ...DEFAULT_SCHOOL_SETTINGS };
  }

  async function saveSchoolSettings(settings) {
    const cleanSettings = { ...settings };
    // ป้องกัน Quota เกิน: ไม่บันทึกไฟล์ภาพดิบขนาดใหญ่ (rawLogoUrl) ลงฐานข้อมูล
    delete cleanSettings.rawLogoUrl;

    try {
      localStorage.setItem(STORAGE_KEYS.SETTINGS, JSON.stringify(cleanSettings));
    } catch (err) {
      console.warn("LocalStorage save settings quota exceeded, trying fallback:", err);
      try {
        // หากพื้นที่ LocalStorage เต็ม ให้ลบฟิลด์ขนาดใหญ่แล้วลองบันทึกเฉพาะการตั้งค่าข้อความ
        const minimalSettings = { ...cleanSettings, logoUrl: "" };
        localStorage.setItem(STORAGE_KEYS.SETTINGS, JSON.stringify(minimalSettings));
      } catch (e2) {
        console.warn("LocalStorage fallback write failed:", e2);
      }
    }

    if (firestoreDb) {
      try {
        await firestoreDb.collection('settings').doc('school').set({
          ...cleanSettings,
          updatedAt: firebase.firestore.FieldValue.serverTimestamp()
        }, { merge: true });
      } catch (e) {
        console.error("Firestore save settings error:", e);
        throw new Error("ไม่สามารถบันทึกข้อมูลโรงเรียนลง Firebase ได้: " + (e.message || e));
      }
    }
  }

  // -------------------------------------------------------------
  // Periods
  // -------------------------------------------------------------
  async function getPeriods() {
    if (firestoreDb) {
      try {
        const doc = await firestoreDb.collection('settings').doc('periods').get();
        if (doc.exists && doc.data().periods) {
          const cloudPeriods = doc.data().periods;
          try {
            localStorage.setItem(STORAGE_KEYS.PERIODS, JSON.stringify(cloudPeriods));
          } catch (e) {}
          return cloudPeriods;
        }
      } catch (e) {
        console.warn("Firestore fetch periods error:", e);
      }
    }

    const local = localStorage.getItem(STORAGE_KEYS.PERIODS);
    if (local) {
      try { return JSON.parse(local); } catch(e){}
    }
    return [...DEFAULT_PERIODS];
  }

  async function savePeriods(periods) {
    localStorage.setItem(STORAGE_KEYS.PERIODS, JSON.stringify(periods));

    if (firestoreDb) {
      try {
        await firestoreDb.collection('settings').doc('periods').set({
          periods,
          updatedAt: firebase.firestore.FieldValue.serverTimestamp()
        });
      } catch (e) {
        console.error("Firestore save periods error:", e);
        throw new Error("ไม่สามารถบันทึกข้อมูลคาบเรียนลง Firebase ได้: " + (e.message || e));
      }
    }
  }

  // -------------------------------------------------------------
  // Academic Calendar & Holidays
  // -------------------------------------------------------------
  async function getAcademicCalendar() {
    if (firestoreDb) {
      try {
        const doc = await firestoreDb.collection('settings').doc('calendar').get();
        if (doc.exists && doc.data()) {
          const data = doc.data();
          const mergedCal = {
            ...DEFAULT_ACADEMIC_CALENDAR,
            ...data,
            holidays: Array.isArray(data.holidays) ? data.holidays : (DEFAULT_ACADEMIC_CALENDAR.holidays || [])
          };
          try {
            localStorage.setItem(STORAGE_KEYS.CALENDAR, JSON.stringify(mergedCal));
          } catch (e) {}
          return mergedCal;
        }
      } catch (e) {
        console.warn("Firestore fetch academic calendar error:", e);
      }
    }

    const local = localStorage.getItem(STORAGE_KEYS.CALENDAR);
    if (local) {
      try {
        const parsed = JSON.parse(local);
        return {
          ...DEFAULT_ACADEMIC_CALENDAR,
          ...parsed,
          holidays: Array.isArray(parsed.holidays) ? parsed.holidays : (DEFAULT_ACADEMIC_CALENDAR.holidays || [])
        };
      } catch (e) {}
    }
    return { ...DEFAULT_ACADEMIC_CALENDAR };
  }

  async function saveAcademicCalendar(calendarData) {
    const cleanData = {
      academicYear: String((calendarData && calendarData.academicYear) || '2569').trim(),
      term: String((calendarData && calendarData.term) || '1').trim(),
      startDate: String((calendarData && calendarData.startDate) || '').trim(),
      endDate: String((calendarData && calendarData.endDate) || '').trim(),
      holidays: Array.isArray(calendarData && calendarData.holidays) ? calendarData.holidays : []
    };

    localStorage.setItem(STORAGE_KEYS.CALENDAR, JSON.stringify(cleanData));

    if (firestoreDb) {
      try {
        await firestoreDb.collection('settings').doc('calendar').set({
          ...cleanData,
          updatedAt: firebase.firestore.FieldValue.serverTimestamp()
        });
      } catch (e) {
        console.error("Firestore save academic calendar error:", e);
        throw new Error("ไม่สามารถบันทึกปฏิทินการศึกษาลง Firebase ได้: " + (e.message || e));
      }
    }

    return cleanData;
  }

  // -------------------------------------------------------------
  // Teachers
  // -------------------------------------------------------------
  async function getTeachers() {
    if (firestoreDb) {
      try {
        const doc = await firestoreDb.collection('teachers').doc('list').get();
        if (doc.exists && doc.data().names && doc.data().names.length > 0) {
          const names = doc.data().names;
          try {
            localStorage.setItem(STORAGE_KEYS.TEACHERS, JSON.stringify(names));
          } catch (e) {}
          return names;
        }
      } catch (e) {
        console.warn("Firestore teachers fetch error:", e);
      }
    }

    const local = localStorage.getItem(STORAGE_KEYS.TEACHERS);
    if (local) {
      try { return JSON.parse(local); } catch(e){}
    }
    localStorage.setItem(STORAGE_KEYS.TEACHERS, JSON.stringify(TEACHER_NAMES));
    return [...TEACHER_NAMES];
  }

  async function saveTeachers(teachersList) {
    localStorage.setItem(STORAGE_KEYS.TEACHERS, JSON.stringify(teachersList));

    if (firestoreDb) {
      try {
        await firestoreDb.collection('teachers').doc('list').set({
          names: teachersList,
          updatedAt: firebase.firestore.FieldValue.serverTimestamp()
        }, { merge: true });
      } catch (e) {
        console.warn("Firestore save teachers error:", e);
        throw new Error("บันทึกรายชื่อครูลง Firebase ไม่สำเร็จ: " + e.message);
      }
    }
  }

  async function getTeacherGrades() {
    if (firestoreDb) {
      try {
        const doc = await firestoreDb.collection('teachers').doc('list').get();
        if (doc.exists && doc.data().grades) {
          const mergedGrades = { ...(DEFAULT_TEACHER_GRADES || {}), ...doc.data().grades };
          try {
            localStorage.setItem(STORAGE_KEYS.TEACHER_GRADES, JSON.stringify(mergedGrades));
          } catch (e) {}
          return mergedGrades;
        }
      } catch (e) {
        console.warn("Firestore fetch teacher grades error:", e);
      }
    }

    const local = localStorage.getItem(STORAGE_KEYS.TEACHER_GRADES);
    if (local) {
      try { return { ...(DEFAULT_TEACHER_GRADES || {}), ...JSON.parse(local) }; } catch(e){}
    }
    const def = DEFAULT_TEACHER_GRADES || {};
    localStorage.setItem(STORAGE_KEYS.TEACHER_GRADES, JSON.stringify(def));
    return { ...def };
  }

  async function saveTeacherGrades(gradesMap) {
    localStorage.setItem(STORAGE_KEYS.TEACHER_GRADES, JSON.stringify(gradesMap));

    if (firestoreDb) {
      try {
        await firestoreDb.collection('teachers').doc('list').set({
          grades: gradesMap,
          updatedAt: firebase.firestore.FieldValue.serverTimestamp()
        }, { merge: true });
      } catch (e) {
        console.warn("Firestore save teacher grades error:", e);
        throw new Error("บันทึกช่วงชั้นคุณครูลง Firebase ไม่สำเร็จ: " + e.message);
      }
    }
  }

  // -------------------------------------------------------------
  // Timetables
  // -------------------------------------------------------------
  function sanitizeSubjectText(val) {
    if (!val || typeof val !== 'string') return val || "";
    return val
      .replace(/สุฃศึกษา/g, "สุขศึกษา")
      .replace(/อังกฤเพิ่มเติม/g, "อังกฤษเพิ่มเติม")
      .replace(/ประวัติศาสร์/g, "ประวัติศาสตร์")
      .replace(/คณิต์/g, "คณิต")
      .replace(/นาฎศิลป์/g, "นาฏศิลป์")
      .replace(/แนะแนว ม\.1-4/g, "แนะแนว ม.1-3")
      .replace(/ชุมนุม ม\.1-4/g, "ชุมนุม ม.1-3")
      .replace(/อบรมคุณธรรม ป\.4-7/g, "อบรมคุณธรรม ป.4-6")
      .replace(/ลูกเสือ - เนตรนารี/g, "ลูกเสือ-เนตรนารี")
      .replace(/ม\.\.+/g, "ม.")
      .replace(/ป\.\.+/g, "ป.")
      .replace(/ม\.\s+(\d)/g, "ม.$1")
      .replace(/ป\.\s+(\d)/g, "ป.$1");
  }

  function sanitizeTimetablesMap(timetablesMap) {
    if (!timetablesMap || typeof timetablesMap !== 'object') return { map: timetablesMap, changed: false };
    let changed = false;
    const cleanedMap = {};
    Object.keys(timetablesMap).forEach(day => {
      const grid = timetablesMap[day];
      if (Array.isArray(grid)) {
        cleanedMap[day] = grid.map(row => {
          if (!Array.isArray(row)) return row;
          return row.map(cell => {
            const cleanCell = sanitizeSubjectText(cell);
            if (cleanCell !== cell) changed = true;
            return cleanCell;
          });
        });
      } else {
        cleanedMap[day] = grid;
      }
    });
    return { map: cleanedMap, changed };
  }

  function buildTimetablesByNameMap(timetablesMap, teacherList) {
    const byName = {};
    if (!timetablesMap || typeof timetablesMap !== 'object') return byName;
    const list = Array.isArray(teacherList) && teacherList.length > 0 ? teacherList : TEACHER_NAMES;
    Object.keys(timetablesMap).forEach(day => {
      const grid = timetablesMap[day];
      if (!Array.isArray(grid)) return;
      byName[day] = {};
      list.forEach((tName, idx) => {
        const key = normalizeTeacherName(tName);
        if (key && Array.isArray(grid[idx])) {
          byName[day][key] = grid[idx];
        }
      });
    });
    return byName;
  }

  function cacheTimetablesByNameLocal(byNameMap) {
    try {
      localStorage.setItem(STORAGE_KEYS.TIMETABLES_BY_NAME, JSON.stringify(byNameMap || {}));
    } catch (e) {}
  }

  function getTimetablesByName() {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.TIMETABLES_BY_NAME);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') return parsed;
      }
    } catch (e) {}
    return buildTimetablesByNameMap(INITIAL_TIMETABLES, TEACHER_NAMES);
  }

  function getScheduleForTeacher(timetablesMap, dayName, teacherName, teacherList, byNameMap) {
    const normName = normalizeTeacherName(teacherName);
    if (!normName || !dayName) return null;

    if (byNameMap && byNameMap[dayName] && Array.isArray(byNameMap[dayName][normName])) {
      return byNameMap[dayName][normName];
    }

    const dayGrid = timetablesMap && timetablesMap[dayName];
    const findRowByIndex = () => {
      if (!Array.isArray(dayGrid) || !Array.isArray(teacherList) || teacherList.length === 0) return null;
      let tIdx = teacherList.indexOf(teacherName);
      if (tIdx < 0) tIdx = teacherList.findIndex(t => normalizeTeacherName(t) === normName);
      return (tIdx >= 0 && Array.isArray(dayGrid[tIdx])) ? dayGrid[tIdx] : null;
    };

    if (Array.isArray(dayGrid) && Array.isArray(teacherList) && dayGrid.length === teacherList.length) {
      const alignedRow = findRowByIndex();
      if (alignedRow) return alignedRow;
    }

    const storedByName = getTimetablesByName();
    if (storedByName && storedByName[dayName] && Array.isArray(storedByName[dayName][normName])) {
      return storedByName[dayName][normName];
    }

    return findRowByIndex();
  }

  async function getAllTimetables() {
    if (firestoreDb) {
      try {
        const [snapshot, teachersDoc] = await Promise.all([
          firestoreDb.collection('timetables').get(),
          firestoreDb.collection('teachers').doc('list').get().catch(() => null)
        ]);
        const canonicalTeachers = (teachersDoc && teachersDoc.exists && Array.isArray(teachersDoc.data().names) && teachersDoc.data().names.length > 0)
          ? teachersDoc.data().names
          : null;

        if (!snapshot.empty) {
          const result = {};
          const docTeachersByDay = {};
          let teachersRef = [];
          snapshot.forEach(doc => {
            const data = doc.data();
            let docTeachers = [];
            if (Array.isArray(data.teachers) && data.teachers.length > 0) {
              docTeachers = data.teachers;
              teachersRef = data.teachers;
            } else if (Array.isArray(data.rows) && data.rows.length > 0) {
              docTeachers = data.rows.map(r => r.teacher || '');
            }
            docTeachersByDay[doc.id] = docTeachers;

            let grid = null;
            if (data.gridJson) {
              try { grid = JSON.parse(data.gridJson); } catch (e) {}
            }
            if (!grid && data.rows && Array.isArray(data.rows)) {
              grid = data.rows.map(r => [
                r.p1 || "", r.p2 || "", r.p3 || "", r.p4 || "", r.p5 || "", r.p6 || "", r.p7 || ""
              ]);
            }
            if (grid) {
              result[doc.id] = grid;
            }
          });
          const days = ["จันทร์", "อังคาร", "พุธ", "พฤหัสบดี", "ศุกร์"];
          const complete = days.every(d => result[d] && result[d].length > 0);
          if (complete) {
            const { map: sanitizedResult, changed } = sanitizeTimetablesMap(result);

            // สร้างแมปตารางสอนผูกกับชื่อครูตรงๆ เพื่อป้องกันปัญหาแถวเยื้อง
            const byName = {};
            const refList = canonicalTeachers || (teachersRef.length ? teachersRef : TEACHER_NAMES);
            days.forEach(d => {
              byName[d] = {};
              const dayGrid = sanitizedResult[d] || [];
              const dTeachers = (docTeachersByDay[d] && docTeachersByDay[d].length > 0) ? docTeachersByDay[d] : refList;
              dayGrid.forEach((row, idx) => {
                const tName = dTeachers[idx];
                const norm = normalizeTeacherName(tName);
                if (norm && Array.isArray(row)) {
                  byName[d][norm] = row;
                }
              });
            });

            // จัดเรียงแถวใน sanitizedResult[d] ให้ตรงกับ canonicalTeachers เสมอ
            const alignedResult = {};
            days.forEach(d => {
              const dTeachers = (docTeachersByDay[d] && docTeachersByDay[d].length > 0) ? docTeachersByDay[d] : refList;
              const matchesCanonical = dTeachers.length === refList.length && dTeachers.every((n, i) => normalizeTeacherName(n) === normalizeTeacherName(refList[i]));
              if (matchesCanonical || Object.keys(byName[d]).length === 0) {
                alignedResult[d] = sanitizedResult[d];
              } else {
                alignedResult[d] = refList.map((tName, i) => {
                  const norm = normalizeTeacherName(tName);
                  return byName[d][norm] || (sanitizedResult[d] && sanitizedResult[d][i]) || ["", "", "", "", "", "", ""];
                });
              }
            });

            try {
              localStorage.setItem(STORAGE_KEYS.TIMETABLES, JSON.stringify(alignedResult));
            } catch (e) {}
            cacheTimetablesByNameLocal(byName);
            if (canonicalTeachers) {
              try {
                localStorage.setItem(STORAGE_KEYS.TEACHERS, JSON.stringify(canonicalTeachers));
              } catch (e) {}
            }

            if (changed) {
              saveAllTimetables(alignedResult, refList).catch(() => {});
            }
            return alignedResult;
          }
        }
      } catch (e) {
        console.warn("Firestore timetables fetch error:", e);
      }
    }

    const local = localStorage.getItem(STORAGE_KEYS.TIMETABLES);
    if (local) {
      try {
        const parsed = JSON.parse(local);
        const { map: cleanLocal, changed } = sanitizeTimetablesMap(parsed);
        if (changed) {
          try { localStorage.setItem(STORAGE_KEYS.TIMETABLES, JSON.stringify(cleanLocal)); } catch (e) {}
        }
        const existingByName = localStorage.getItem(STORAGE_KEYS.TIMETABLES_BY_NAME);
        if (!existingByName) {
          let localTeachers = TEACHER_NAMES;
          try {
            const tRaw = localStorage.getItem(STORAGE_KEYS.TEACHERS);
            if (tRaw) {
              const tParsed = JSON.parse(tRaw);
              if (Array.isArray(tParsed) && tParsed.length > 0) localTeachers = tParsed;
            }
          } catch (e) {}
          const firstDay = cleanLocal["จันทร์"] || [];
          if (localTeachers.length === firstDay.length) {
            cacheTimetablesByNameLocal(buildTimetablesByNameMap(cleanLocal, localTeachers));
          }
        }
        return cleanLocal;
      } catch (e) {}
    }

    try { localStorage.setItem(STORAGE_KEYS.TIMETABLES, JSON.stringify(INITIAL_TIMETABLES)); } catch (e) {}
    cacheTimetablesByNameLocal(buildTimetablesByNameMap(INITIAL_TIMETABLES, TEACHER_NAMES));
    return JSON.parse(JSON.stringify(INITIAL_TIMETABLES));
  }

  async function saveDayTimetable(day, dayGrid, teacherList) {
    const all = await getAllTimetables();
    all[day] = dayGrid;
    try { localStorage.setItem(STORAGE_KEYS.TIMETABLES, JSON.stringify(all)); } catch (e) {}
    if (Array.isArray(teacherList) && teacherList.length > 0) {
      cacheTimetablesByNameLocal(buildTimetablesByNameMap(all, teacherList));
    }

    if (firestoreDb) {
      try {
        // แปลงตาราง 2D ให้เป็น array of objects เพื่อรองรับข้อจำกัดของ Firestore (ไม่รองรับ Nested Array)
        const rows = dayGrid.map((p, idx) => ({
          teacher: (teacherList && teacherList[idx]) || '',
          p1: p[0] || "",
          p2: p[1] || "",
          p3: p[2] || "",
          p4: p[3] || "",
          p5: p[4] || "",
          p6: p[5] || "",
          p7: p[6] || ""
        }));

        await firestoreDb.collection('timetables').doc(day).set({
          rows: rows,
          gridJson: JSON.stringify(dayGrid),
          teachers: teacherList || [],
          updatedAt: firebase.firestore.FieldValue.serverTimestamp()
        });
      } catch (e) {
        console.warn("Firestore save day timetable error:", e);
        throw new Error("บันทึกลง Firebase ไม่สำเร็จ: " + e.message);
      }
    }
  }

  async function saveAllTimetables(timetablesMap, teacherList) {
    try { localStorage.setItem(STORAGE_KEYS.TIMETABLES, JSON.stringify(timetablesMap)); } catch (e) {}
    if (Array.isArray(teacherList) && teacherList.length > 0) {
      cacheTimetablesByNameLocal(buildTimetablesByNameMap(timetablesMap, teacherList));
    }

    if (firestoreDb) {
      try {
        const days = ["จันทร์", "อังคาร", "พุธ", "พฤหัสบดี", "ศุกร์"];
        for (const day of days) {
          const dayGrid = timetablesMap[day] || [];
          const rows = dayGrid.map((p, idx) => ({
            teacher: (teacherList && teacherList[idx]) || '',
            p1: p[0] || "",
            p2: p[1] || "",
            p3: p[2] || "",
            p4: p[3] || "",
            p5: p[4] || "",
            p6: p[5] || "",
            p7: p[6] || ""
          }));

          await firestoreDb.collection('timetables').doc(day).set({
            rows: rows,
            gridJson: JSON.stringify(dayGrid),
            teachers: teacherList || [],
            updatedAt: firebase.firestore.FieldValue.serverTimestamp()
          });
        }
      } catch (e) {
        console.warn("Firestore save all timetables error:", e);
        throw new Error("บันทึกตารางสอนลง Firebase ไม่สำเร็จ: " + e.message);
      }
    }
    return true;
  }

  // -------------------------------------------------------------
  // Substitutions
  // -------------------------------------------------------------
  function buildSubstitutionDocId(date, absentTeacher, periodId) {
    const safeTeacher = String(absentTeacher || '').trim().replace(/[\/\s#?\[\]]/g, '_');
    const safePeriod = periodId !== undefined && periodId !== null ? periodId : 0;
    return `sub_${date}_${safeTeacher}_${safePeriod}`;
  }

  function deduplicateSubstitutions(list) {
    if (!list || list.length === 0) return { cleanList: [], zombieIds: [] };

    // จัดกลุ่มตาม (date + absentTeacher)
    const grouped = {};
    list.forEach(item => {
      const groupKey = `${item.date || ''}__${String(item.absentTeacher || '').trim()}`;
      if (!grouped[groupKey]) grouped[groupKey] = [];
      grouped[groupKey].push(item);
    });

    const cleanList = [];
    const zombieIds = [];

    Object.values(grouped).forEach(groupItems => {
      // ตรวจสอบว่าในกลุ่มนี้มีคาบสอนแทนจริง (periodId > 0) หรือไม่
      const hasActualPeriods = groupItems.some(it => Number(it.periodId) > 0);

      // จัดกลุ่มย่อยตาม periodId
      const periodMap = {};
      groupItems.forEach(item => {
        const pid = Number(item.periodId) || 0;
        // ถ้ามีคาบสอนแทนจริงแล้ว แต่เรคคอร์ดนี้เป็น periodId 0 (เรคคอร์ดว่างเดิม) ให้ถือเป็น zombie
        if (hasActualPeriods && pid === 0) {
          if (item.id) zombieIds.push(item.id);
          return;
        }

        if (!periodMap[pid]) {
          periodMap[pid] = item;
        } else {
          // ถ้ามี periodId ซ้ำกัน ให้เลือกรายการที่ใหม่กว่า (เปรียบเทียบ createdAt)
          const existing = periodMap[pid];
          const existingTime = new Date(existing.createdAt || 0).getTime();
          const itemTime = new Date(item.createdAt || 0).getTime();
          if (itemTime >= existingTime) {
            if (existing.id) zombieIds.push(existing.id);
            periodMap[pid] = item;
          } else {
            if (item.id) zombieIds.push(item.id);
          }
        }
      });

      Object.values(periodMap).forEach(item => cleanList.push(item));
    });

    // เรียงลำดับรายการตามเวลาจริงจากใหม่ไปเก่าอย่างแม่นยำ
    cleanList.sort((a, b) => {
      const timeA = new Date(a.createdAt || a.date || 0).getTime();
      const timeB = new Date(b.createdAt || b.date || 0).getTime();
      return timeB - timeA;
    });

    return { cleanList, zombieIds };
  }

  async function getSubstitutions() {
    let rawList = [];
    let fetchedFromCloud = false;

    if (firestoreDb) {
      try {
        const snapshot = await firestoreDb.collection('substitutions')
          .orderBy('createdAt', 'desc')
          .get();

        fetchedFromCloud = true;

        if (!snapshot.empty) {
          snapshot.forEach(doc => {
            const data = doc.data();
            rawList.push({
              id: doc.id,
              date: data.date,
              dayOfWeek: data.dayOfWeek,
              absentTeacher: data.absentTeacher,
              leaveType: data.leaveType,
              periodId: data.periodId,
              periodTime: data.periodTime,
              subject: data.subject,
              room: data.room,
              substituteTeacher: data.substituteTeacher,
              isSelf: Boolean(data.isSelf),
              notes: data.notes || '',
              createdAt: data.createdAt ? (data.createdAt.toDate ? data.createdAt.toDate().toISOString() : data.createdAt) : new Date().toISOString()
            });
          });
        }
      } catch (e) {
        console.warn("Firestore fetch substitutions error:", e);
      }
    }

    if (!fetchedFromCloud) {
      const local = localStorage.getItem(STORAGE_KEYS.SUBSTITUTIONS);
      rawList = local ? JSON.parse(local) : [];
    }

    // กรองและลบข้อมูลที่ซ้ำซ้อนออก
    const { cleanList, zombieIds } = deduplicateSubstitutions(rawList);

    // ซิงค์บันทึก cleanList ลง LocalStorage อย่างปลอดภัย
    try {
      localStorage.setItem(STORAGE_KEYS.SUBSTITUTIONS, JSON.stringify(cleanList));
    } catch (storageErr) {
      console.warn("LocalStorage save substitutions quota note:", storageErr);
    }

    // หากพบเรคคอร์ดที่ซ้ำซ้อนใน Firestore ให้สั่งลบแบบเงียบๆ ใน Background เพื่อคลีนฐานข้อมูล
    if (firestoreDb && zombieIds.length > 0) {
      (async () => {
        try {
          const batch = firestoreDb.batch();
          zombieIds.slice(0, 450).forEach(zid => {
            batch.delete(firestoreDb.collection('substitutions').doc(zid));
          });
          await batch.commit();
          console.log(`[Auto-Clean] กำจัดข้อมูลซ้ำซ้อนที่ตกค้างใน Firestore สำเร็จ ${zombieIds.length} รายการ`);
        } catch (err) {
          console.warn("[Auto-Clean] ลบข้อมูลซ้ำซ้อนตกค้างไม่สำเร็จ:", err);
        }
      })();
    }

    return cleanList;
  }

  async function recordSubstitutions(records) {
    if (!records || records.length === 0) return await getSubstitutions();

    // 1. รวบรวมคู่ (date + absentTeacher) ทั้งหมดที่กำลังจะบันทึก
    const targetPairs = [];
    const seenPairs = new Set();
    records.forEach(r => {
      const pairKey = `${r.date}__${String(r.absentTeacher || '').trim()}`;
      if (!seenPairs.has(pairKey)) {
        seenPairs.add(pairKey);
        targetPairs.push({ date: r.date, absentTeacher: String(r.absentTeacher || '').trim() });
      }
    });

    // 2. กำหนด doc ID ตามรูปแบบตายตัว (Deterministic ID) ป้องกันการสุ่ม ID ใหม่จนเกิดข้อมูลเบิ้ล
    const newRecordsWithId = records.map(rec => {
      const safePeriodId = rec.periodId !== undefined ? Number(rec.periodId) : 0;
      const deterministicId = buildSubstitutionDocId(rec.date, rec.absentTeacher, safePeriodId);
      return {
        id: deterministicId,
        date: rec.date,
        dayOfWeek: rec.dayOfWeek || '',
        absentTeacher: rec.absentTeacher,
        leaveType: rec.leaveType || 'ไปราชการ',
        periodId: safePeriodId,
        periodTime: rec.periodTime || '',
        subject: rec.subject || '',
        room: rec.room || '',
        substituteTeacher: rec.substituteTeacher || '',
        isSelf: Boolean(rec.isSelf),
        notes: rec.notes || '',
        createdAt: new Date().toISOString()
      };
    });

    // Helper สำหรับแบ่ง Batch ไม่ให้เกินโควต้า 500 รายการต่อคำสั่งของ Firestore
    async function commitFirestoreOps(ops) {
      if (!firestoreDb || !ops || ops.length === 0) return;
      const CHUNK_SIZE = 450;
      for (let i = 0; i < ops.length; i += CHUNK_SIZE) {
        const batch = firestoreDb.batch();
        const chunk = ops.slice(i, i + CHUNK_SIZE);
        chunk.forEach(op => {
          if (op.type === 'delete') batch.delete(op.ref);
          else if (op.type === 'set') batch.set(op.ref, op.data);
          else if (op.type === 'update') batch.update(op.ref, op.data);
        });
        await batch.commit();
      }
    }

    // 3. จัดการใน Firestore: ลบเอกสารเดิมที่ไม่ได้อยู่ในชุดใหม่ (ป้องกันคาบเก่าค้าง) แล้วบันทึกชุดใหม่
    if (firestoreDb) {
      try {
        const ops = [];
        const newIdsSet = new Set(newRecordsWithId.map(r => r.id));

        for (const pair of targetPairs) {
          const snapshot = await firestoreDb.collection('substitutions')
            .where('date', '==', pair.date)
            .where('absentTeacher', '==', pair.absentTeacher)
            .get();

          snapshot.forEach(doc => {
            if (!newIdsSet.has(doc.id)) {
              ops.push({ type: 'delete', ref: doc.ref });
            }
          });
        }

        const serverTs = (typeof firebase !== 'undefined' && firebase.firestore && firebase.firestore.FieldValue)
          ? firebase.firestore.FieldValue.serverTimestamp()
          : new Date();

        newRecordsWithId.forEach(r => {
          const docRef = firestoreDb.collection('substitutions').doc(r.id);
          ops.push({
            type: 'set',
            ref: docRef,
            data: {
              ...r,
              createdAt: serverTs,
              updatedAt: serverTs
            }
          });
        });

        await commitFirestoreOps(ops);
      } catch (e) {
        console.error("Firestore record substitutions error:", e);
        throw new Error("ไม่สามารถบันทึกข้อมูลลง Firebase ได้: " + (e.message || e));
      }
    }

    // 4. จัดการใน LocalStorage: ลบข้อมูลเดิมของ (date + absentTeacher) ออก แล้วแทนที่ด้วยชุดใหม่โดยไม่ต้องดึง Firestore 1000 รายการซ้ำ
    const current = getLocalSubstitutionsCached();
    const oldFiltered = current.filter(r => !seenPairs.has(`${r.date}__${String(r.absentTeacher || '').trim()}`));
    const updated = [...newRecordsWithId, ...oldFiltered];
    const { cleanList } = deduplicateSubstitutions(updated);
    try {
      localStorage.setItem(STORAGE_KEYS.SUBSTITUTIONS, JSON.stringify(cleanList));
    } catch (e) {}

    return cleanList;
  }

  function getLocalSubstitutionsCached() {
    try {
      const local = localStorage.getItem(STORAGE_KEYS.SUBSTITUTIONS);
      return local ? JSON.parse(local) : [];
    } catch (e) {
      return [];
    }
  }

  async function deleteSubstitution(id) {
    if (firestoreDb) {
      try {
        await firestoreDb.collection('substitutions').doc(id).delete();
      } catch (e) {
        console.error("Firestore delete substitution error:", e);
        throw new Error("ไม่สามารถลบข้อมูลจาก Firebase ได้: " + (e.message || e));
      }
    }
    const current = getLocalSubstitutionsCached();
    const updated = current.filter(r => r.id !== id);
    try {
      localStorage.setItem(STORAGE_KEYS.SUBSTITUTIONS, JSON.stringify(updated));
    } catch (e) {}
    return updated;
  }

  async function deleteSubstitutionsBatch(ids) {
    if (!ids || ids.length === 0) return getLocalSubstitutionsCached();
    const idSet = new Set(ids);

    if (firestoreDb) {
      try {
        const batch = firestoreDb.batch();
        ids.forEach(id => {
          batch.delete(firestoreDb.collection('substitutions').doc(id));
        });
        await batch.commit();
      } catch (e) {
        console.error("Firestore batch delete substitutions error:", e);
        throw new Error("ไม่สามารถลบข้อมูลจาก Firebase ได้: " + (e.message || e));
      }
    }

    const current = getLocalSubstitutionsCached();
    const updated = current.filter(r => !idSet.has(r.id));
    try {
      localStorage.setItem(STORAGE_KEYS.SUBSTITUTIONS, JSON.stringify(updated));
    } catch (e) {}
    return updated;
  }

  async function deleteSubstitutionsForTeacher(date, absentTeacher) {
    const cleanTeacher = String(absentTeacher || '').trim();

    if (firestoreDb) {
      try {
        const snapshot = await firestoreDb.collection('substitutions')
          .where('date', '==', date)
          .where('absentTeacher', '==', cleanTeacher)
          .get();

        if (!snapshot.empty) {
          const batch = firestoreDb.batch();
          snapshot.forEach(doc => {
            batch.delete(doc.ref);
          });
          await batch.commit();
        }
      } catch (e) {
        console.error("Firestore delete substitutions for teacher error:", e);
        throw new Error("ไม่สามารถลบข้อมูลจาก Firebase ได้: " + (e.message || e));
      }
    }

    const current = getLocalSubstitutionsCached();
    const updated = current.filter(r => !(r.date === date && String(r.absentTeacher || '').trim() === cleanTeacher));
    try {
      localStorage.setItem(STORAGE_KEYS.SUBSTITUTIONS, JSON.stringify(updated));
    } catch (e) {}
    return updated;
  }

  async function clearSubstitutionHistory() {
    if (!firestoreDb) {
      throw new Error('ยังไม่ได้เชื่อมต่อ Firebase จึงล้างประวัติส่วนกลางไม่ได้');
    }

    const collection = firestoreDb.collection('substitutions');
    let deletedCount = 0;
    while (true) {
      const snapshot = await collection.limit(450).get();
      if (snapshot.empty) break;

      const batch = firestoreDb.batch();
      snapshot.forEach(doc => batch.delete(doc.ref));
      await batch.commit();
      deletedCount += snapshot.size;
    }

    localStorage.removeItem(STORAGE_KEYS.SUBSTITUTIONS);
    return deletedCount;
  }

  async function migrateTeacherNameInSubstitutions(oldName, newName) {
    const cleanOld = String(oldName || '').trim();
    const cleanNew = String(newName || '').trim();
    if (!cleanOld || !cleanNew || cleanOld === cleanNew) return 0;

    let updatedCount = 0;

    if (firestoreDb) {
      try {
        const [absentSnap, subSnap] = await Promise.all([
          firestoreDb.collection('substitutions').where('absentTeacher', '==', cleanOld).get(),
          firestoreDb.collection('substitutions').where('substituteTeacher', '==', cleanOld).get()
        ]);

        const docMap = new Map();
        absentSnap.forEach(doc => docMap.set(doc.id, { ref: doc.ref, data: doc.data() || {} }));
        subSnap.forEach(doc => {
          if (!docMap.has(doc.id)) docMap.set(doc.id, { ref: doc.ref, data: doc.data() || {} });
        });

        if (docMap.size > 0) {
          const serverTs = (typeof firebase !== 'undefined' && firebase.firestore && firebase.firestore.FieldValue)
            ? firebase.firestore.FieldValue.serverTimestamp()
            : new Date();
          const ops = [];

          docMap.forEach(({ ref, data }, docId) => {
            const wasAbsent = String(data.absentTeacher || '').trim() === cleanOld;
            const wasSub = String(data.substituteTeacher || '').trim() === cleanOld;
            if (!wasAbsent && !wasSub) return;

            updatedCount++;
            if (wasAbsent) {
              const newId = buildSubstitutionDocId(data.date, cleanNew, data.periodId);
              const nextData = {
                ...data,
                id: newId,
                absentTeacher: cleanNew,
                substituteTeacher: wasSub ? cleanNew : (data.substituteTeacher || ''),
                updatedAt: serverTs
              };
              const targetRef = firestoreDb.collection('substitutions').doc(newId);
              ops.push({ type: 'set', ref: targetRef, data: nextData });
              if (newId !== docId) {
                ops.push({ type: 'delete', ref });
              }
            } else {
              ops.push({
                type: 'update',
                ref,
                data: {
                  substituteTeacher: cleanNew,
                  updatedAt: serverTs
                }
              });
            }
          });

          const CHUNK_SIZE = 450;
          for (let i = 0; i < ops.length; i += CHUNK_SIZE) {
            const batch = firestoreDb.batch();
            ops.slice(i, i + CHUNK_SIZE).forEach(op => {
              if (op.type === 'delete') batch.delete(op.ref);
              else if (op.type === 'set') batch.set(op.ref, op.data);
              else if (op.type === 'update') batch.update(op.ref, op.data);
            });
            await batch.commit();
          }
        }
      } catch (e) {
        console.error("Firestore migrate teacher name error:", e);
        throw new Error("อัปเดตประวัติการสอนแทนหลังเปลี่ยนชื่อครูไม่สำเร็จ: " + (e.message || e));
      }
    }

    const current = getLocalSubstitutionsCached();
    if (Array.isArray(current) && current.length > 0) {
      let localChanged = false;
      const migrated = current.map(r => {
        if (!r) return r;
        const wasAbsent = String(r.absentTeacher || '').trim() === cleanOld;
        const wasSub = String(r.substituteTeacher || '').trim() === cleanOld;
        if (!wasAbsent && !wasSub) return r;
        localChanged = true;
        return {
          ...r,
          id: wasAbsent ? buildSubstitutionDocId(r.date, cleanNew, r.periodId) : r.id,
          absentTeacher: wasAbsent ? cleanNew : r.absentTeacher,
          substituteTeacher: wasSub ? cleanNew : r.substituteTeacher
        };
      });
      if (localChanged) {
        const { cleanList } = deduplicateSubstitutions(migrated);
        try {
          localStorage.setItem(STORAGE_KEYS.SUBSTITUTIONS, JSON.stringify(cleanList));
        } catch (e) {}
      }
    }

    return updatedCount;
  }

  // -------------------------------------------------------------
  // Seed All Data to Firebase
  // -------------------------------------------------------------
  async function seedAllDataToFirebase() {
    if (!firestoreDb) {
      throw new Error("กรุณาเชื่อมต่อ Firebase ให้เรียบร้อยก่อนทำการ Seed ข้อมูล");
    }

    const teachers = await getTeachers();
    const timetables = await getAllTimetables();
    const settings = await getSchoolSettings();
    const periods = await getPeriods();

    // 1. Settings
    await firestoreDb.collection('settings').doc('school').set({
      ...settings,
      updatedAt: firebase.firestore.FieldValue.serverTimestamp()
    });

    // 2. Periods
    await firestoreDb.collection('settings').doc('periods').set({
      periods,
      updatedAt: firebase.firestore.FieldValue.serverTimestamp()
    });

    // 3. Teachers & Grades
    const teacherGrades = await getTeacherGrades();
    await firestoreDb.collection('teachers').doc('list').set({
      names: teachers,
      grades: teacherGrades,
      updatedAt: firebase.firestore.FieldValue.serverTimestamp()
    });

    // 4. Timetables (5 days)
    const days = ["จันทร์", "อังคาร", "พุธ", "พฤหัสบดี", "ศุกร์"];
    for (const day of days) {
      const dayGrid = timetables[day] || [];
      const rows = dayGrid.map((p, idx) => ({
        teacher: teachers[idx] || '',
        p1: p[0] || "",
        p2: p[1] || "",
        p3: p[2] || "",
        p4: p[3] || "",
        p5: p[4] || "",
        p6: p[5] || "",
        p7: p[6] || ""
      }));

      await firestoreDb.collection('timetables').doc(day).set({
        rows: rows,
        gridJson: JSON.stringify(dayGrid),
        teachers: teachers,
        updatedAt: firebase.firestore.FieldValue.serverTimestamp()
      });
    }

    return true;
  }

  const api = {
    DEFAULT_FIREBASE_CONFIG,
    getFirebaseConfig,
    parseConfigInput,
    saveFirebaseConfig,
    initFirebaseClient,
    testFirebaseConnection,
    getSchoolSettings,
    saveSchoolSettings,
    getPeriods,
    savePeriods,
    getAcademicCalendar,
    saveAcademicCalendar,
    getTeachers,
    saveTeachers,
    getTeacherGrades,
    saveTeacherGrades,
    getAllTimetables,
    buildTimetablesByNameMap,
    getTimetablesByName,
    getScheduleForTeacher,
    saveDayTimetable,
    saveAllTimetables,
    getSubstitutions,
    recordSubstitutions,
    deleteSubstitution,
    deleteSubstitutionsBatch,
    deleteSubstitutionsForTeacher,
    migrateTeacherNameInSubstitutions,
    clearSubstitutionHistory,
    seedAllDataToFirebase
  };

  global.TeachDatabase = api;
  global.TeachSupabase = api;
})(typeof window !== 'undefined' ? window : this);
