/**
 * Motor de geocodificación gratuita v2 para direcciones argentinas.
 * Combina limpieza de entre-calles/pisos/typos + cascada:
 *   1) Georef Argentina (datos.gob.ar)
 *   2) Photon (OSM con sesgo en Ituzaingó / CABA)
 *   3) Nominatim (OpenStreetMap)
 *   4) Fallback por localidad / provincia
 */

const GEOREF_URL = 'https://apis.datos.gob.ar/georef/api';
const PHOTON_URL = 'https://photon.komoot.io/api/';
const NOMINATIM_URL = 'https://nominatim.openstreetmap.org/search';
const USER_AGENT = 'MixPoint-Logistica/2.0';

const DEPOSITO_MIXPOINT = {
    lat: -34.6584,
    lng: -58.6672,
    nombre: 'Depósito Mix Point (Ituzaingó)'
};

const CABA_CENTRO = {
    lat: -34.6158,
    lng: -58.4333
};

const PROVINCIAS_ARG = {
    'neuquen': 'Neuquén',
    'cordoba': 'Córdoba',
    'santa fe': 'Santa Fe',
    'mendoza': 'Mendoza',
    'tucuman': 'Tucumán',
    'salta': 'Salta',
    'entre rios': 'Entre Ríos',
    'corrientes': 'Corrientes',
    'misiones': 'Misiones',
    'chaco': 'Chaco',
    'san juan': 'San Juan',
    'san luis': 'San Luis',
    'rio negro': 'Río Negro',
    'chubut': 'Chubut',
    'santa cruz': 'Santa Cruz',
    'la pampa': 'La Pampa',
    'jujuy': 'Jujuy',
    'santiago del estero': 'Santiago del Estero',
    'catamarca': 'Catamarca',
    'la rioja': 'La Rioja',
    'formosa': 'Formosa',
    'tierra del fuego': 'Tierra del Fuego',
    'buenos aires': 'Buenos Aires'
};

const LOCALIDAD_A_PARTIDO = {
    ituzaingo: 'Ituzaingó',
    ituzsimgo: 'Ituzaingó',
    'villa udaondo': 'Ituzaingó',
    'parque leloir': 'Ituzaingó',
    moron: 'Morón',
    castelar: 'Morón',
    haedo: 'Morón',
    'el palomar': 'Morón',
    palomar: 'Morón',
    'villa sarmiento': 'Morón',
    hurlingham: 'Hurlingham',
    'villa tesei': 'Hurlingham',
    tesei: 'Hurlingham',
    'william morris': 'Hurlingham',
    moreno: 'Moreno',
    trujui: 'Moreno',
    'paso del rey': 'Moreno',
    'la reja': 'Moreno',
    'francisco alvarez': 'Moreno',
    merlo: 'Merlo',
    padua: 'Merlo',
    'san antonio de padua': 'Merlo',
    libertad: 'Merlo',
    pontevedra: 'Merlo',
    'mariano acosta': 'Merlo',
    'parque san martin': 'Merlo',
    'ramos mejia': 'La Matanza',
    'san justo': 'La Matanza',
    'lomas del mirador': 'La Matanza',
    'villa luzuriaga': 'La Matanza',
    'la tablada': 'La Matanza',
    tapiales: 'La Matanza',
    'isidro casanova': 'La Matanza',
    laferrere: 'La Matanza',
    'gregorio de laferrere': 'La Matanza',
    'gonzalez catan': 'La Matanza',
    'ciudad evita': 'La Matanza',
    ciudadela: 'Tres de Febrero',
    caseros: 'Tres de Febrero',
    'santos lugares': 'Tres de Febrero',
    'martin coronado': 'Tres de Febrero',
    'loma hermosa': 'Tres de Febrero',
    palermo: 'Ciudad Autónoma de Buenos Aires',
    'villa ballester': 'General San Martín',
    'san martin': 'General San Martín',
    'villa lynch': 'General San Martín',
    'jose leon suarez': 'General San Martín',
    'villa martelli': 'Vicente López',
    olivos: 'Vicente López',
    florida: 'Vicente López',
    munro: 'Vicente López',
    avellaneda: 'Avellaneda',
    'villa dominico': 'Avellaneda',
    'v.dominico': 'Avellaneda',
    'v dominico': 'Avellaneda',
    dominico: 'Avellaneda',
    'villa corina': 'Avellaneda',
    wilde: 'Avellaneda',
    sarandi: 'Avellaneda',
    gerli: 'Avellaneda',
    lanus: 'Lanús',
    'lomas de zamora': 'Lomas de Zamora',
    banfield: 'Lomas de Zamora',
    temperley: 'Lomas de Zamora',
    'florencio varela': 'Florencio Varela',
    varela: 'Florencio Varela',
    quilmes: 'Quilmes',
    ezpeleta: 'Quilmes',
    bernal: 'Quilmes',
    'don bosco': 'Quilmes',
    'san francisco solano': 'Quilmes',
    solano: 'Quilmes',
    berazategui: 'Berazategui',
    'monte grande': 'Esteban Echeverría',
    'esteban echeverria': 'Esteban Echeverría',
    'luis guillon': 'Esteban Echeverría',
    'el jaguel': 'Esteban Echeverría',
    '9 de abril': 'Esteban Echeverría',
    ezeiza: 'Ezeiza',
    canning: 'Ezeiza',
    'tristan suarez': 'Ezeiza',
    'san miguel': 'San Miguel',
    'bella vista': 'San Miguel',
    muniz: 'San Miguel',
    'jose c paz': 'José C. Paz',
    'jose c. paz': 'José C. Paz',
    'malvinas argentinas': 'Malvinas Argentinas',
    'grand bourg': 'Malvinas Argentinas',
    'los polvorines': 'Malvinas Argentinas',
    tortuguitas: 'Malvinas Argentinas',
    'pablo nogues': 'Malvinas Argentinas',
    adrogue: 'Almirante Brown',
    burzaco: 'Almirante Brown',
    longchamps: 'Almirante Brown',
    claypole: 'Almirante Brown',
    'rafael calzada': 'Almirante Brown',
    'la plata': 'La Plata',
    'city bell': 'La Plata',
    gonnet: 'La Plata',
    sanisidro: 'San Isidro',
    'san isidro': 'San Isidro',
    beccar: 'San Isidro',
    martinez: 'San Isidro',
    'san fernando': 'San Fernando',
    virreyes: 'San Fernando',
    victoria: 'San Fernando',
    tigre: 'Tigre',
    pilar: 'Pilar',
    escobar: 'Escobar',
    'belen de escobar': 'Escobar',
    garin: 'Escobar',
    'ingeniero maschwitz': 'Escobar',
    lujan: 'Luján'
};

const BARRIOS_CABA = new Set([
    'caba', 'capital federal', 'capital', 'caballito', 'boedo', 'almagro', 'floresta',
    'mataderos', 'villa lugano', 'lugano', 'villa del parque', 'villa devoto', 'devoto',
    'villa urquiza', 'urquiza', 'flores', 'liniers', 'montserrat', 'monserrat',
    'san telmo', 'palermo', 'belgrano', 'recoleta', 'retiro', 'barracas', 'la boca',
    'paternal', 'chacarita', 'colegiales', 'nunez', 'saavedra', 'constitucion',
    'parque patricios', 'pompeya', 'nueva pompeya', 'villa crespo', 'parque chacabuco',
    'villa luro', 'versalles', 'monte castro', 'villa real', 'puerto madero', 'balvanera'
]);

const VARIANTES_CALLES = [
    [/\b33\s+orientales\b/gi, 'Treinta y Tres Orientales'],
    [/\b9\s+de\s+julio\b/gi, 'Nueve de Julio'],
    [/\b25\s+de\s+mayo\b/gi, 'Veinticinco de Mayo'],
    [/\b12\s+de\s+octubre\b/gi, 'Doce de Octubre']
];

function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

function sinAcentos(str) {
    return String(str || '')
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .trim();
}

function capitalizarTexto(str) {
    return String(str || '')
        .trim()
        .replace(/\s+/g, ' ')
        .split(' ')
        .map((w) => (w ? w.charAt(0).toUpperCase() + w.slice(1).toLowerCase() : ''))
        .join(' ');
}

function haversineKm(lat1, lng1, lat2, lng2) {
    const toRad = (deg) => (deg * Math.PI) / 180;
    const R = 6371;
    const dLat = toRad(lat2 - lat1);
    const dLng = toRad(lng2 - lng1);
    const a =
        Math.sin(dLat / 2) * Math.sin(dLat / 2) +
        Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) *
        Math.sin(dLng / 2) * Math.sin(dLng / 2);
    return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function esDireccionInvalida(texto) {
    const clean = sinAcentos(texto);
    if (!clean || clean.length < 3) return true;
    const ignorar = [
        'retiro en deposito',
        'retira en deposito',
        'retiro local',
        'sin direccion',
        'n/a',
        '-',
        'deposito',
        'calle',
        'calle, zona barrio',
        'zona barrio',
        'sin datos',
        'a confirmar',
        'pendiente',
        'ninguna',
        'test',
        'prueba'
    ];
    if (ignorar.includes(clean)) return true;
    if (/^calle(\s*,?\s*(zona\s*)?barrio)?$/i.test(clean)) return true;
    return false;
}

/**
 * Extrae localidad limpia desde `city` o desde los segmentos separados por coma de `address`.
 */
function extraerLocalidad(address = '', city = '') {
    const locExplicita = String(city || '').trim();
    if (locExplicita && !esDireccionInvalida(locExplicita)) {
        return capitalizarTexto(locExplicita);
    }
    const partes = String(address || '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
    if (partes.length < 2) return '';

    for (let i = partes.length - 1; i >= 1; i -= 1) {
        const seg = sinAcentos(partes[i]);
        if (!seg || seg.length < 3) continue;
        if (/^(argentina|bs as|buenos aires|pba|gba)$/.test(seg)) continue;
        if (/^(piso|dpto|dto|depto|torre|casa|entre|entr|erntre)\b/.test(seg)) continue;
        // Quitar mención final "avellaneda" pegada a "villa corina avellaneda" se mantiene útil
        return capitalizarTexto(partes[i]);
    }
    return '';
}

/**
 * Normaliza una dirección argentina libre (con entre-calles, pisos, torres y typos)
 * devolviendo componentes listos para geocodificar.
 */
function limpiarDireccionArgentina(address = '', city = '') {
    const rawAddr = esDireccionInvalida(address) ? '' : String(address || '').trim();
    const rawCity = esDireccionInvalida(city) ? '' : String(city || '').trim();
    const todoNorm = sinAcentos(`${rawAddr} ${rawCity}`);

    // Detectar provincia explícita distinta de Buenos Aires (ej. Neuquén, Córdoba...)
    let provinciaDetectada = null;
    for (const [clave, nombre] of Object.entries(PROVINCIAS_ARG)) {
        if (clave !== 'buenos aires' && new RegExp(`\\b${clave}\\b`, 'i').test(todoNorm)) {
            provinciaDetectada = nombre;
            break;
        }
    }

    const partes = rawAddr.split(',').map((s) => s.trim()).filter(Boolean);
    let calleRaw = (partes[0] || '').replace(/^[.,;\s]+/, '').trim();
    let localidad = rawCity;

    if (!localidad && partes.length > 1) {
        for (let i = partes.length - 1; i >= 1; i -= 1) {
            const pNorm = sinAcentos(partes[i]);
            if (provinciaDetectada && pNorm === sinAcentos(provinciaDetectada)) continue;
            if (/^(argentina|buenos aires|bs as|pba|gba)$/.test(pNorm)) continue;
            if (/^(piso|dpto|dto|depto|torre|casa)\b/.test(pNorm)) continue;
            localidad = partes[i];
            break;
        }
    }

    // Limpiar ruido de zona/provincia/barrio adjunto a la localidad
    localidad = String(localidad || '')
        .replace(/\b(zona\s+(?:oeste|sur|norte|este)|gba|amba|buenos\s+aires|bs\.?\s*as\.?|pba|argentina)\b/gi, ' ')
        .replace(/^(.{3,}?)\s+\bbarrio\b.*$/i, '$1')
        .replace(/[.,;\s]+$/g, '')
        .replace(/^[.,;\s]+/g, '')
        .replace(/\s+/g, ' ')
        .trim();

    // Si en realidad no había altura/calle sino solo ciudad/provincia ("Las Lajas, Neuquén, La buitrera")
    if (!/\d/.test(calleRaw) && partes.length > 1 && !localidad) {
        localidad = calleRaw;
    }

    // Limpiar ruido dentro de la calle
    let calleLimpia = calleRaw
        // Separar letra y número pegados ("ORIENTALES970" -> "ORIENTALES 970")
        .replace(/([A-Za-zÁÉÍÓÚÑáéíóúñ])(\d{2,5})\b/g, '$1 $2')
        .replace(/\bavc\.?\s*/gi, 'Av ')
        .replace(/\bgral\.?\s*/gi, 'General ')
        .replace(/\bpte\.?\s*/gi, 'Presidente ')
        // Quitar desde entre-calles / esquina / piso / dpto en adelante (incluye DPTO2 pegado)
        .replace(/\b(entre|entr|erntre|ent|esq|esquina|dpto|dto|depto|piso|torre|casa|timbre|lote|manzana|mz|pb|local)(?:\b|\d).*$/i, '')
        // Quitar piso ordinal suelto como "1°piso", "2°" tras altura (e.g. "Yerbal 896 1°piso C")
        .replace(/\b(\d{1,5})\s+\d{1,2}\s*(?:°|ro|do|to|piso)\b.*$/i, '$1')
        // Quitar número de dpto / letra pegada después de la altura ("3300 Dto 2", "123 B")
        .replace(/^(.+?\b\d{1,5})\s+(?:[A-Za-z]|[A-Za-z]{1,2}\d+)\s*$/i, '$1')
        .replace(/[.,;]+$/g, '')
        .replace(/\s+/g, ' ')
        .trim();

    // Resolver partido y detección de CABA (sin confundir nombres de calle como "Álvar Núñez" con barrios)
    const locNorm = sinAcentos(localidad);
    const tieneMarcaExplicitaCaba = /\b(caba|c\.a\.b\.a\.?|capital federal|ciudad autonoma de buenos aires)\b/i.test(todoNorm);

    let partido = null;
    if (!tieneMarcaExplicitaCaba && locNorm) {
        for (const [keyLoc, partNombre] of Object.entries(LOCALIDAD_A_PARTIDO)) {
            if (locNorm.includes(keyLoc)) {
                partido = partNombre;
                break;
            }
        }
    }

    let esCaba = false;
    if (partido === 'Ciudad Autónoma de Buenos Aires') {
        esCaba = true;
        partido = null;
    } else if (!partido) {
        if (tieneMarcaExplicitaCaba) {
            esCaba = true;
        } else if (locNorm) {
            for (const barrio of BARRIOS_CABA) {
                if (new RegExp(`\\b${barrio}\\b`, 'i').test(locNorm)) {
                    esCaba = true;
                    break;
                }
            }
        } else if (/\b(av\.?\s*san\s*juan|avc\.?\s*san\s*juan|carlos\s*calvo)\b/i.test(todoNorm)) {
            esCaba = true;
        }
    }

    // Extraer altura numérica si existe
    const alturaMatch = calleLimpia.match(/\b(\d{1,5})\b$/);
    const altura = alturaMatch ? alturaMatch[1] : null;

    // Variantes de calle (ej. "33 ORIENTALES 970" -> "Treinta y Tres Orientales 970")
    const variantesCalle = [calleLimpia];
    for (const [regex, reemplazo] of VARIANTES_CALLES) {
        if (regex.test(calleLimpia)) {
            variantesCalle.push(calleLimpia.replace(regex, reemplazo));
        }
    }

    return {
        calleLimpia,
        variantesCalle: [...new Set(variantesCalle.filter(Boolean))],
        altura,
        localidad: localidad ? capitalizarTexto(localidad) : '',
        locNorm,
        partido,
        esCaba,
        provincia: provinciaDetectada || (esCaba ? 'Ciudad Autónoma de Buenos Aires' : 'Buenos Aires'),
        tieneProvinciaExterna: Boolean(provinciaDetectada)
    };
}

async function fetchJsonTimeout(url, options = {}, timeoutMs = 4500) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
        const res = await fetch(url, { ...options, signal: controller.signal });
        if (!res.ok) return null;
        return await res.json();
    } catch {
        return null;
    } finally {
        clearTimeout(timer);
    }
}

const STOPWORDS_LOC = new Set([
    'villa', 'san', 'zona', 'barrio', 'sur', 'norte', 'oeste', 'este', 'gba', 'buenos', 'aires'
]);

function puntuarCandidatoGeo(lat, lng, textoCandidato, parsed) {
    const normCand = sinAcentos(textoCandidato);
    let score = 0;
    let locMatch = false;

    const partidoMatch = Boolean(parsed.partido && normCand.includes(sinAcentos(parsed.partido)));
    if (partidoMatch) {
        score += 45;
        locMatch = true;
    }

    if (parsed.locNorm) {
        const tokensLoc = parsed.locNorm
            .split(/\s+/)
            .filter((w) => w.length >= 3 && !STOPWORDS_LOC.has(w));
        const matchedTokens = tokensLoc.filter((t) => normCand.includes(t));
        const minNeeded = Math.min(2, tokensLoc.length);
        const exactOrTokenMatch = normCand.includes(parsed.locNorm)
            || (tokensLoc.length > 0 && matchedTokens.length >= minNeeded);
        if (exactOrTokenMatch) {
            score += 50;
            locMatch = true;
        }
    }

    if (parsed.esCaba && (normCand.includes('ciudad autonoma') || normCand.includes('comuna') || normCand.includes('caba'))) {
        score += 45;
        locMatch = true;
    }
    if (parsed.tieneProvinciaExterna && normCand.includes(sinAcentos(parsed.provincia))) {
        score += 60;
        locMatch = true;
    }

    // Evitar falsos positivos cercanos a Ituzaingó/CABA cuando el cliente explicitó otra localidad que no coincide
    if (parsed.locNorm && !locMatch && !parsed.esCaba) {
        score -= 45;
    }

    // Proximidad al centro esperado (CABA o Depósito Ituzaingó)
    const refPoint = parsed.esCaba ? CABA_CENTRO : DEPOSITO_MIXPOINT;
    const distKm = haversineKm(refPoint.lat, refPoint.lng, lat, lng);

    if (!parsed.tieneProvinciaExterna) {
        if (distKm <= 30) score += 30;
        else if (distKm <= 65) score += 18;
        else if (distKm > 120 && !locMatch) score -= 50;
    }

    score -= distKm * 0.15;
    return { score, distKm, locMatch };
}

/**
 * Motor 1: Georef Argentina (oficial, rápido, muy buena cobertura de alturas en Argentina)
 */
async function buscarEnGeoref(parsed) {
    if (!parsed.calleLimpia || !parsed.altura) return null;

    for (const calleQuery of parsed.variantesCalle) {
        const params = new URLSearchParams({
            direccion: calleQuery,
            max: '10'
        });

        if (parsed.esCaba) {
            params.set('provincia', 'Ciudad Autónoma de Buenos Aires');
        } else if (parsed.partido) {
            params.set('departamento', parsed.partido);
            params.set('provincia', 'Buenos Aires');
        } else if (parsed.tieneProvinciaExterna) {
            params.set('provincia', parsed.provincia);
        } else if (parsed.locNorm) {
            params.set('provincia', 'Buenos Aires');
        }

        let data = await fetchJsonTimeout(`${GEOREF_URL}/direcciones?${params.toString()}`, {
            headers: { Accept: 'application/json' }
        }, 4200);

        // Si filtrando por departamento no devolvió resultados, reintentar solo con provincia Buenos Aires
        if ((!data?.direcciones || data.direcciones.length === 0) && parsed.partido) {
            params.delete('departamento');
            data = await fetchJsonTimeout(`${GEOREF_URL}/direcciones?${params.toString()}`, {
                headers: { Accept: 'application/json' }
            }, 4200);
        }

        const candidatos = (data?.direcciones || []).filter(
            (d) => Number.isFinite(d?.ubicacion?.lat) && Number.isFinite(d?.ubicacion?.lon)
        );
        if (candidatos.length === 0) continue;

        const evaluados = candidatos
            .map((d) => {
                const nom = [d.nomenclatura, d.localidad_censal?.nombre, d.departamento?.nombre, d.provincia?.nombre]
                    .filter(Boolean)
                    .join(', ');
                const { score, distKm, locMatch } = puntuarCandidatoGeo(d.ubicacion.lat, d.ubicacion.lon, nom, parsed);
                return { d, score, distKm, locMatch };
            })
            .sort((a, b) => b.score - a.score);

        const mejor = evaluados[0];
        if (!mejor) continue;

        // Evitar falsos positivos cuando se especificó localidad y el candidato no coincide
        if (parsed.locNorm && !mejor.locMatch && mejor.score < 20) {
            continue;
        }
        if (!parsed.tieneProvinciaExterna && !mejor.locMatch && mejor.distKm > 120) {
            continue;
        }

        return {
            lat: Number(mejor.d.ubicacion.lat),
            lng: Number(mejor.d.ubicacion.lon),
            displayName: mejor.d.nomenclatura || calleQuery,
            fuente: 'georef',
            precision: 'exacta'
        };
    }

    return null;
}

/**
 * Motor 2: Photon (Komoot / OSM) con sesgo geográfico en Ituzaingó / CABA cuando corresponde
 */
async function buscarEnPhoton(query, parsed, precision = 'exacta') {
    if (!query || !query.trim()) return null;

    const params = new URLSearchParams({
        q: query.trim(),
        limit: '6'
    });
    const usarBias = Boolean(parsed.partido) || parsed.esCaba || !parsed.locNorm;
    if (usarBias && !parsed.tieneProvinciaExterna) {
        const bias = parsed.esCaba ? CABA_CENTRO : DEPOSITO_MIXPOINT;
        params.set('lat', String(bias.lat));
        params.set('lon', String(bias.lng));
    }

    const data = await fetchJsonTimeout(`${PHOTON_URL}?${params.toString()}`, {
        headers: { Accept: 'application/json' }
    }, 4200);

    const features = (data?.features || []).filter((f) => {
        const cc = String(f?.properties?.countrycode || '').toUpperCase();
        const coords = f?.geometry?.coordinates;
        if (cc !== 'AR' || !Array.isArray(coords) || !Number.isFinite(coords[0]) || !Number.isFinite(coords[1])) {
            return false;
        }
        if (precision === 'localidad' && f?.properties?.osm_key === 'highway') {
            return false;
        }
        return true;
    });

    if (features.length === 0) return null;

    const calleTokens = sinAcentos(parsed.calleLimpia)
        .split(/\s+/)
        .filter((w) => w.length >= 3 && !/^\d+$/.test(w));

    const evaluados = features
        .map((f) => {
            const p = f.properties || {};
            const [lon, lat] = f.geometry.coordinates;
            const texto = [p.name, p.street, p.housenumber, p.city, p.district, p.county, p.state]
                .filter(Boolean)
                .join(', ');
            let { score, distKm, locMatch } = puntuarCandidatoGeo(lat, lon, texto, parsed);

            if (precision === 'exacta') {
                if (parsed.altura && String(p.housenumber || '') === parsed.altura) {
                    score += 45;
                } else if (parsed.altura && !p.housenumber) {
                    // Sin altura exacta en OSM: preferir solo si al menos coincide la calle
                    score -= 10;
                }
                const normStreet = sinAcentos(`${p.street || ''} ${p.name || ''}`);
                if (calleTokens.length > 0 && calleTokens.some((t) => normStreet.includes(t))) {
                    score += 25;
                }
            }

            return { lat, lon, texto, p, score, distKm, locMatch };
        })
        .sort((a, b) => b.score - a.score);

    const mejor = evaluados[0];
    if (!mejor) return null;

    if (parsed.locNorm && !mejor.locMatch && mejor.score < 15) {
        return null;
    }
    if (precision === 'exacta' && !parsed.tieneProvinciaExterna && !mejor.locMatch && mejor.distKm > 120) {
        return null;
    }

    // Si en búsqueda "exacta" Photon no matcheó la calle ni la altura (cayó a nombre de barrio genérico), dejar que Nominatim intente antes de usar localidad
    if (precision === 'exacta' && parsed.altura && !mejor.p.housenumber && !mejor.p.street) {
        return null;
    }

    return {
        lat: Number(mejor.lat),
        lng: Number(mejor.lon),
        displayName: mejor.texto || query,
        fuente: 'photon',
        precision
    };
}

/**
 * Motor 3: Nominatim (OpenStreetMap)
 */
async function buscarEnNominatim(query, parsed, precision = 'exacta') {
    if (!query || !query.trim()) return null;

    const params = new URLSearchParams({
        format: 'json',
        limit: '3',
        countrycodes: 'ar',
        q: query.trim()
    });
    if (!parsed.tieneProvinciaExterna && (!parsed.locNorm || Boolean(parsed.partido) || parsed.esCaba)) {
        params.set('viewbox', '-59.1,-34.2,-58.1,-35.1');
    }

    const data = await fetchJsonTimeout(`${NOMINATIM_URL}?${params.toString()}`, {
        method: 'GET',
        headers: {
            'User-Agent': USER_AGENT,
            Accept: 'application/json',
            'Accept-Language': 'es-AR,es;q=0.9'
        }
    }, 4500);

    if (!Array.isArray(data) || data.length === 0) return null;

    const evaluados = data
        .map((item) => {
            const lat = parseFloat(item.lat);
            const lng = parseFloat(item.lon);
            if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
            const { score, distKm, locMatch } = puntuarCandidatoGeo(lat, lng, item.display_name || '', parsed);
            return { lat, lng, displayName: item.display_name || query, score, distKm, locMatch };
        })
        .filter(Boolean)
        .sort((a, b) => b.score - a.score);

    const mejor = evaluados[0];
    if (!mejor) return null;
    if (!parsed.tieneProvinciaExterna && !mejor.locMatch && mejor.distKm > 120) return null;

    return {
        lat: mejor.lat,
        lng: mejor.lng,
        displayName: mejor.displayName,
        fuente: 'nominatim',
        precision
    };
}

/**
 * Geocodifica una dirección argentina combinando Georef -> Photon -> Nominatim -> Fallback localidad.
 */
async function geocodeAddress(address, city = '') {
    const parsed = limpiarDireccionArgentina(address, city);
    if (!parsed.calleLimpia && !parsed.localidad && !parsed.tieneProvinciaExterna) {
        return null;
    }

    // 1. Georef oficial (si tenemos calle + altura)
    const rGeoref = await buscarEnGeoref(parsed);
    if (rGeoref) return rGeoref;

    // 2. Photon (con calle limpia + localidad/provincia)
    if (parsed.calleLimpia) {
        for (const calleQuery of parsed.variantesCalle) {
            const qPhoton = [
                calleQuery,
                parsed.localidad || (parsed.esCaba ? 'Ciudad Autónoma de Buenos Aires' : ''),
                !parsed.esCaba ? parsed.provincia : '',
                'Argentina'
            ].filter(Boolean).join(', ');
            const rPhoton = await buscarEnPhoton(qPhoton, parsed, 'exacta');
            if (rPhoton) return rPhoton;
        }
    }

    // 3. Nominatim (con calle limpia)
    if (parsed.calleLimpia) {
        const qNom = [
            parsed.calleLimpia,
            parsed.localidad || (parsed.esCaba ? 'Ciudad Autónoma de Buenos Aires' : ''),
            !parsed.esCaba ? parsed.provincia : '',
            'Argentina'
        ].filter(Boolean).join(', ');
        const rNom = await buscarEnNominatim(qNom, parsed, 'exacta');
        if (rNom) return rNom;
    }

    // 4. Fallback por localidad o provincia
    const fallbackLoc = parsed.localidad || (parsed.esCaba ? 'Ciudad Autónoma de Buenos Aires' : (parsed.tieneProvinciaExterna ? parsed.provincia : ''));
    if (fallbackLoc) {
        const qFallback = [
            fallbackLoc,
            parsed.tieneProvinciaExterna && sinAcentos(fallbackLoc) !== sinAcentos(parsed.provincia) ? parsed.provincia : (!parsed.esCaba && !parsed.tieneProvinciaExterna ? 'Buenos Aires' : ''),
            'Argentina'
        ].filter(Boolean).join(', ');

        const rPhotonLoc = await buscarEnPhoton(qFallback, parsed, 'localidad');
        if (rPhotonLoc) return rPhotonLoc;

        await sleep(1050);
        const rNomLoc = await buscarEnNominatim(qFallback, parsed, 'localidad');
        if (rNomLoc) return rNomLoc;
    }

    return null;
}

/**
 * Geocodifica en segundo plano y persiste lat/lng en cliente y/o remito sin bloquear al usuario.
 */
async function geocodificarYGuardarEnFondo(db, { remitoId = null, clienteId = null, address = '', city = '' }) {
    try {
        const coords = await geocodeAddress(address, city);
        if (!coords) return null;

        if (remitoId) {
            await db.run(
                'UPDATE remitos SET lat = $1, lng = $2 WHERE id = $3 AND (lat IS NULL OR lng IS NULL)',
                [coords.lat, coords.lng, remitoId]
            );
        }
        if (clienteId) {
            await db.run(
                'UPDATE clientes SET lat = COALESCE(lat, $1), lng = COALESCE(lng, $2) WHERE id = $3',
                [coords.lat, coords.lng, clienteId]
            );
        }
        return coords;
    } catch (err) {
        console.warn('[Geocoding] Error al geocodificar en segundo plano:', err.message);
        return null;
    }
}

module.exports = {
    geocodeAddress,
    geocodificarYGuardarEnFondo,
    limpiarDireccionArgentina,
    extraerLocalidad,
    sleep,
    DEPOSITO_MIXPOINT,
    USER_AGENT
};
