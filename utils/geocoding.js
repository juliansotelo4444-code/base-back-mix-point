/**
 * Utilidad de geocodificación gratuita mediante Nominatim (OpenStreetMap).
 * Respeta la política de User-Agent y soporta fallback por localidad en Buenos Aires, Argentina.
 */

const NOMINATIM_URL = 'https://nominatim.openstreetmap.org/search';
const USER_AGENT = 'MixPoint-Logistica/1.0';

const DEPOSITO_MIXPOINT = {
    lat: -34.6584,
    lng: -58.6672,
    nombre: 'Depósito Mix Point (Ituzaingó)'
};

function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

function esDireccionInvalida(texto) {
    const clean = String(texto || '').trim().toLowerCase();
    if (!clean || clean.length < 3) return true;
    const ignorar = [
        'retiro en deposito',
        'retiro en depósito',
        'retira en deposito',
        'retira en depósito',
        'retiro local',
        'sin direccion',
        'sin dirección',
        'n/a',
        '-',
        'deposito',
        'depósito'
    ];
    return ignorar.includes(clean);
}

function normalizarQuery(partes) {
    const limpias = partes
        .map((p) => String(p || '').trim())
        .filter(Boolean);
    const unido = limpias.join(', ');
    if (!unido) return '';

    const lower = unido.toLowerCase();
    const sufijos = [];
    if (!lower.includes('buenos aires') && !lower.includes('caba') && !lower.includes('capital federal')) {
        sufijos.push('Buenos Aires');
    }
    if (!lower.includes('argentina')) {
        sufijos.push('Argentina');
    }
    return sufijos.length ? `${unido}, ${sufijos.join(', ')}` : unido;
}

async function consultarNominatim(query, timeoutMs = 4500) {
    if (!query || !query.trim()) return null;

    const url = `${NOMINATIM_URL}?format=json&limit=1&countrycodes=ar&q=${encodeURIComponent(query.trim())}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
        const res = await fetch(url, {
            method: 'GET',
            headers: {
                'User-Agent': USER_AGENT,
                'Accept': 'application/json',
                'Accept-Language': 'es-AR,es;q=0.9'
            },
            signal: controller.signal
        });

        if (!res.ok) return null;
        const data = await res.json();
        if (!Array.isArray(data) || data.length === 0) return null;

        const first = data[0];
        const lat = parseFloat(first.lat);
        const lng = parseFloat(first.lon);
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;

        return {
            lat,
            lng,
            displayName: first.display_name || query
        };
    } catch {
        return null;
    } finally {
        clearTimeout(timer);
    }
}

/**
 * Geocodifica una dirección y localidad en Buenos Aires, Argentina.
 * - 1er intento: `${address}, ${city}, Buenos Aires, Argentina`
 * - 2do intento (fallback): `${city}, Buenos Aires, Argentina` (respetando 1s entre intentos)
 */
async function geocodeAddress(address, city = '') {
    const dir = esDireccionInvalida(address) ? '' : String(address || '').trim();
    const loc = esDireccionInvalida(city) ? '' : String(city || '').trim();

    if (!dir && !loc) return null;

    // 1er intento: dirección + localidad
    if (dir) {
        const q1 = normalizarQuery([dir, loc]);
        const r1 = await consultarNominatim(q1);
        if (r1) {
            return { ...r1, precision: 'exacta' };
        }
    }

    // 2do intento: fallback por localidad (o parte posterior a la coma si no había city explícita)
    let fallbackCity = loc;
    if (!fallbackCity && dir.includes(',')) {
        const partes = dir.split(',').map((s) => s.trim()).filter(Boolean);
        if (partes.length > 1) {
            fallbackCity = partes[partes.length - 1];
        }
    }

    if (fallbackCity) {
        if (dir) await sleep(1050); // Respetar rate-limit de Nominatim (1 req/seg)
        const q2 = normalizarQuery([fallbackCity]);
        const r2 = await consultarNominatim(q2);
        if (r2) {
            return { ...r2, precision: 'localidad' };
        }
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
    sleep,
    DEPOSITO_MIXPOINT,
    USER_AGENT
};
