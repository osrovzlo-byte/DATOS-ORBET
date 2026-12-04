// ==========================================================================
// DATOS ORBET - MOTOR DE PRONÓSTICOS Y DATOS ALTERNATIVOS
// Inspirado en juegoactivo.com/datos/animalitos
// Archivo: js/juegoActivoEngine.js
// ==========================================================================

class JuegoActivoEngine {
  /**
   * Devuelve la fecha local en formato YYYY-MM-DD (evita saltos de día por UTC)
   */
  static getLocalDateISO(dateObj = new Date()) {
    const y = dateObj.getFullYear();
    const m = String(dateObj.getMonth() + 1).padStart(2, '0');
    const d = String(dateObj.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  /**
   * Normaliza el número del animalito preservando '0' (Delfín), '00' (Ballena) y letras
   */
  static normalizeAnimalNum(rawNum) {
    if (rawNum === null || rawNum === undefined) return '';
    const s = String(rawNum).trim().toUpperCase();
    if (!s) return '';
    if (s === '00' || s === '0') return s;
    if (/^\d+$/.test(s) && s.length === 1) return '0' + s;
    return s;
  }

  /**
   * Obtiene el listado ordenado de calientes (mayor retraso primero) y el conjunto
   * de números que ya salieron durante el día de hoy para esa lotería.
   */
  static getOfficialStatsSnapshot(loteriaKey, targetDate = new Date()) {
    const key = (typeof normalizarLoteriaKey === 'function')
      ? normalizarLoteriaKey(loteriaKey)
      : loteriaKey;
    const todayLocal = this.getLocalDateISO(targetDate);

    let statsData = null;
    if (typeof getCachedLotteryStats === 'function') {
      statsData = getCachedLotteryStats(key);
    }
    if ((!statsData || statsData.length === 0) && typeof generarDatosCanonicosBase === 'function') {
      statsData = generarDatosCanonicosBase(key);
    }

    const drawnTodaySet = new Set();
    let cacheIsFromToday = false;

    if (statsData && statsData.timestamp) {
      const tsDate = new Date(statsData.timestamp);
      if (!isNaN(tsDate.getTime())) {
        cacheIsFromToday = (this.getLocalDateISO(tsDate) === todayLocal);
      }
    }

    const items = Array.isArray(statsData) ? statsData : [];
    items.forEach((item) => {
      const n = this.normalizeAnimalNum(item.numero !== undefined ? item.numero : item.key);
      if (!n) return;

      const fechaItem = String(item.fechaUltimaSalida || '').trim();
      const isZeroDaysToday = (
        !statsData.isInitialCanonical &&
        cacheIsFromToday &&
        typeof item.diasSinSalir === 'number' &&
        item.diasSinSalir === 0
      );

      if (fechaItem === todayLocal || isZeroDaysToday) {
        drawnTodaySet.add(n);
      }
    });

    if (typeof DatosOrbetDB !== 'undefined' && typeof DatosOrbetDB.getLottery === 'function') {
      const lotto = DatosOrbetDB.getLottery(key);
      if (lotto && Array.isArray(lotto.results)) {
        lotto.results.forEach((r) => {
          if (r && r.date === todayLocal && r.number !== undefined) {
            const rn = this.normalizeAnimalNum(r.number);
            if (rn) drawnTodaySet.add(rn);
          }
        });
      }
    }

    const sortedHot = [...items].sort((a, b) => {
      const da = typeof a.diasSinSalir === 'number' ? a.diasSinSalir : -1;
      const db = typeof b.diasSinSalir === 'number' ? b.diasSinSalir : -1;
      if (db !== da) return db - da;
      return (a.rank || 999) - (b.rank || 999);
    });

    return {
      sortedHot,
      drawnTodaySet,
      todayLocal
    };
  }

  /**
   * Genera los pronósticos y juegos de datos alternativos para una lotería y fecha dada
   */
  static generatePronosticos(loteriaKey = 'guacharoactivo', customDate = null) {
    const key = (typeof normalizarLoteriaKey === 'function')
      ? normalizarLoteriaKey(loteriaKey)
      : loteriaKey;

    const config = (typeof LOTERIAS_CONFIG !== 'undefined' && LOTERIAS_CONFIG[key])
      ? LOTERIAS_CONFIG[key]
      : { nombre: 'Guácharo Activo', type: 'animalitos_75', maxNumber: 75 };

    const dateObj = customDate ? new Date(customDate) : new Date();
    const day = dateObj.getDate();
    const month = dateObj.getMonth() + 1;
    const year = dateObj.getFullYear();
    const dateStr = `${day.toString().padStart(2, '0')}/${month.toString().padStart(2, '0')}/${year}`;

    // Obtener universo de animales
    let universe = typeof ANIMALITOS_38_LIST !== 'undefined' ? ANIMALITOS_38_LIST : [];
    if ((config.type === 'animalitos_101' || key === 'selvaplus') && typeof ANIMALITOS_101_LIST !== 'undefined') {
      universe = ANIMALITOS_101_LIST;
    } else if (config.type === 'animalitos_75' && typeof ANIMALITOS_75_LIST !== 'undefined') {
      universe = ANIMALITOS_75_LIST;
    } else if (config.type === 'animalitos_40' && typeof ANIMALITOS_40_LIST !== 'undefined') {
      universe = ANIMALITOS_40_LIST;
    }

    const universeMap = new Map();
    universe.forEach((u) => {
      universeMap.set(this.normalizeAnimalNum(u.num), u);
    });

    const { sortedHot, drawnTodaySet } = this.getOfficialStatsSnapshot(key, dateObj);

    // Semilla determinística basada en fecha y lotería para consistencia diaria
    let seed = 0;
    const keyStr = `${key}-${year}-${month}-${day}`;
    for (let i = 0; i < keyStr.length; i++) {
      seed = (seed * 31 + keyStr.charCodeAt(i)) % 100000;
    }

    const pseudoRand = (offset = 0) => {
      const x = Math.sin(seed + offset) * 10000;
      return x - Math.floor(x);
    };

    const getAnimalAt = (index) => {
      const idx = Math.abs(index) % universe.length;
      return universe[idx] || universe[0];
    };

    /**
     * Selecciona un animalito del universo garantizando que NO haya salido hoy
     * y evitando duplicados ya usados cuando haya opciones disponibles.
     */
    const pickEligibleAnimal = (startIndex, avoidNums = new Set()) => {
      if (!universe.length) return { num: '0', name: 'Delfín' };
      const base = Math.abs(startIndex) % universe.length;

      for (let step = 0; step < universe.length; step++) {
        const cand = universe[(base + step) % universe.length];
        const cNum = this.normalizeAnimalNum(cand.num);
        if (!drawnTodaySet.has(cNum) && !avoidNums.has(cNum)) {
          return cand;
        }
      }

      for (let step = 0; step < universe.length; step++) {
        const cand = universe[(base + step) % universe.length];
        const cNum = this.normalizeAnimalNum(cand.num);
        if (!drawnTodaySet.has(cNum)) {
          return cand;
        }
      }

      return getAnimalAt(base);
    };

    // 1. DATO FIJO DEL DÍA: Siempre el #1 más caliente / enjaulado (con más días sin salir)
    const fijoProb = Math.floor(88 + pseudoRand(2) * 10); // 88% a 97%
    const schedules = config.schedules || ['10:00 AM', '01:00 PM', '04:00 PM'];
    const horarioFijo = schedules[Math.floor(pseudoRand(3) * schedules.length)];

    let animalFijo = null;
    const hotTopCandidate = sortedHot.find((item) => {
      const n = this.normalizeAnimalNum(item.numero !== undefined ? item.numero : item.key);
      return n && !drawnTodaySet.has(n);
    });

    if (hotTopCandidate) {
      const rawNum = hotTopCandidate.numero !== undefined ? hotTopCandidate.numero : hotTopCandidate.key;
      const normNum = this.normalizeAnimalNum(rawNum);
      const univEntry = universeMap.get(normNum);
      animalFijo = {
        num: normNum || String(rawNum),
        name: hotTopCandidate.animal || hotTopCandidate.extra || (univEntry ? univEntry.name : `Animal ${normNum}`)
      };
    } else {
      const fijoIdx = Math.floor(pseudoRand(1) * universe.length);
      animalFijo = pickEligibleAnimal(fijoIdx);
    }

    const usedNums = new Set([this.normalizeAnimalNum(animalFijo.num)]);

    // 2. LOS 2 MÁS FUERTES (La Morocha de Oro) - Sin repetir ni usar salidos hoy
    const morochaIdx1 = Math.floor(pseudoRand(4) * universe.length);
    const animalMorocha1 = pickEligibleAnimal(morochaIdx1, usedNums);
    usedNums.add(this.normalizeAnimalNum(animalMorocha1.num));

    let morochaIdx2 = Math.floor(pseudoRand(5) * universe.length);
    if (morochaIdx2 === morochaIdx1) morochaIdx2 = (morochaIdx1 + 5) % universe.length;
    const animalMorocha2 = pickEligibleAnimal(morochaIdx2, usedNums);
    usedNums.add(this.normalizeAnimalNum(animalMorocha2.num));

    // 3. EL BOMBAZO / ANIMALITO SORPRESA (Tapado) - Sin usar salidos hoy
    const sorpresaIdx = Math.floor(pseudoRand(6) * universe.length);
    const animalSorpresa = pickEligibleAnimal(sorpresaIdx, usedNums);
    usedNums.add(this.normalizeAnimalNum(animalSorpresa.num));

    // 4. LA SERIE CALIENTE DEL DÍA (filtrando cualquier animalito que ya salió hoy)
    const seriesCatalogo = [
      {
        nombre: 'Serie de las Aves',
        icono: '🦅',
        animales: [
          { num: '07', name: 'Perico' },
          { num: '09', name: 'Águila' },
          { num: '14', name: 'Paloma' },
          { num: '17', name: 'Pavo' }
        ],
        respaldo: ['39', '42', '45', '50', '51', '57', '64', '67', '71', '74', '21', '25']
      },
      {
        nombre: 'Serie de los Felinos',
        icono: '🦁',
        animales: [
          { num: '05', name: 'León' },
          { num: '10', name: 'Tigre' },
          { num: '11', name: 'Gato' },
          { num: '59', name: 'Pantera' }
        ],
        respaldo: ['46', '68', '66', '15', '27', '16', '08']
      },
      {
        nombre: 'Serie de Cuadrúpedos',
        icono: '🐎',
        animales: [
          { num: '02', name: 'Toro' },
          { num: '12', name: 'Caballo' },
          { num: '18', name: 'Burro' },
          { num: '23', name: 'Cebra' }
        ],
        respaldo: ['01', '19', '20', '22', '26', '34', '35', '29', '24']
      },
      {
        nombre: 'Serie Acuática',
        icono: '🐬',
        animales: [
          { num: '00', name: 'Ballena' },
          { num: '0', name: 'Delfín' },
          { num: '30', name: 'Caimán' },
          { num: '33', name: 'Pescado' }
        ],
        respaldo: ['06', '52', '56', '63', '73', '31']
      }
    ];

    const rawSerie = seriesCatalogo[Math.floor(pseudoRand(7) * seriesCatalogo.length)];
    const serieUsedNums = new Set();
    const serieAnimales = [];

    rawSerie.animales.forEach((a) => {
      const n = this.normalizeAnimalNum(a.num);
      const univEntry = universeMap.get(n);
      if (univEntry && !drawnTodaySet.has(n) && !serieUsedNums.has(n)) {
        serieUsedNums.add(n);
        serieAnimales.push(univEntry);
      }
    });

    if (serieAnimales.length < 4 && Array.isArray(rawSerie.respaldo)) {
      rawSerie.respaldo.forEach((bNum) => {
        if (serieAnimales.length >= 4) return;
        const n = this.normalizeAnimalNum(bNum);
        const univEntry = universeMap.get(n);
        if (univEntry && !drawnTodaySet.has(n) && !serieUsedNums.has(n)) {
          serieUsedNums.add(n);
          serieAnimales.push(univEntry);
        }
      });
    }

    if (serieAnimales.length < 4) {
      for (let i = 0; i < universe.length && serieAnimales.length < 4; i++) {
        const cand = universe[(Math.floor(pseudoRand(7 + i) * universe.length) + i) % universe.length];
        const n = this.normalizeAnimalNum(cand.num);
        if (!drawnTodaySet.has(n) && !serieUsedNums.has(n)) {
          serieUsedNums.add(n);
          serieAnimales.push(cand);
        }
      }
    }

    const serieSeleccionada = {
      nombre: rawSerie.nombre,
      icono: rawSerie.icono,
      animales: serieAnimales
    };

    // 5. LA ESTRELLA DE LA SUERTE (PENTALFA: 5 animales sin repetir ni salidos hoy)
    const estrellaAnimals = [];
    for (let k = 8; estrellaAnimals.length < 5 && k < 1000; k++) {
      const idx = Math.floor(pseudoRand(k) * universe.length);
      const cand = getAnimalAt(idx);
      const cNum = this.normalizeAnimalNum(cand.num);
      if (!drawnTodaySet.has(cNum) && !usedNums.has(cNum)) {
        usedNums.add(cNum);
        estrellaAnimals.push(cand);
      }
    }
    for (let i = 0; estrellaAnimals.length < 5 && i < universe.length; i++) {
      const cand = universe[i];
      const cNum = this.normalizeAnimalNum(cand.num);
      if (!drawnTodaySet.has(cNum) && !usedNums.has(cNum)) {
        usedNums.add(cNum);
        estrellaAnimals.push(cand);
      }
    }

    return {
      loteriaKey: key,
      loteriaNombre: config.nombre,
      fecha: dateStr,
      datoFijo: {
        animal: animalFijo,
        probabilidad: `${fijoProb}%`,
        horarioRecomendado: horarioFijo
      },
      laMorocha: [animalMorocha1, animalMorocha2],
      elBombazo: animalSorpresa,
      serieCaliente: serieSeleccionada,
      estrellaSuerte: estrellaAnimals
    };
  }
}

// Exponer globalmente
if (typeof window !== 'undefined') {
  window.JuegoActivoEngine = JuegoActivoEngine;
}
if (typeof module !== 'undefined' && module.exports) {
  module.exports = { JuegoActivoEngine };
}
