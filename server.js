const express = require('express');
const cors = require('cors');
const fs = require('fs');
const path = require('path');
const puppeteer = require('puppeteer-extra');
const StealthPlugin = require('puppeteer-extra-plugin-stealth');

// Load env variables
require('dotenv').config();

// Use the stealth plugin to bypass basic bot detection
puppeteer.use(StealthPlugin());

const app = express();
const PORT = process.env.PORT || 3000;

// Enable CORS and JSON parsing
app.use(cors());
app.use(express.json());

// Serve static frontend assets from public directory
app.use(express.static(path.join(__dirname, 'public')));

// Path to data files
const OFFLINE_DB_PATH = path.join(__dirname, 'offline_data.json');
const FAVORITES_PATH = path.join(__dirname, 'favorites.json');

// Helper to load offline database
function loadOfflineDb() {
    try {
        if (fs.existsSync(OFFLINE_DB_PATH)) {
            return JSON.parse(fs.readFileSync(OFFLINE_DB_PATH, 'utf8'));
        }
    } catch (err) {
        console.error('Error reading offline database:', err);
    }
    return { stations: [], trains: [] };
}

// Helper to load favorites
function loadFavorites() {
    try {
        if (fs.existsSync(FAVORITES_PATH)) {
            return JSON.parse(fs.readFileSync(FAVORITES_PATH, 'utf8'));
        }
    } catch (err) {
        console.error('Error reading favorites:', err);
    }
    const initial = { trains: [], stations: [] };
    fs.writeFileSync(FAVORITES_PATH, JSON.stringify(initial, null, 2));
    return initial;
}

// Helper to save favorites
function saveFavorites(favorites) {
    try {
        fs.writeFileSync(FAVORITES_PATH, JSON.stringify(favorites, null, 2));
        return true;
    } catch (err) {
        console.error('Error saving favorites:', err);
        return false;
    }
}

// Global cache for dynamically generated trains (to support ANY train number query)
const dynamicTrainsCache = new Map();

// Helper to generate a consistent mock train schedule based on its number
function generateDynamicTrain(trainNo, optFrom = null, optTo = null) {
    const db = loadOfflineDb();
    
    // Seeded random helper based on trainNo string
    let seed = 0;
    for (let i = 0; i < trainNo.length; i++) {
        seed += trainNo.charCodeAt(i) * Math.pow(10, i);
    }
    const pseudoRand = (offset) => {
        const x = Math.sin(seed + offset) * 10000;
        return x - Math.floor(x);
    };

    // Pick a number of stations (between 5 and 10)
    const numStations = Math.floor(pseudoRand(1) * 6) + 5;
    
    // If specific origin/destination are requested, pin them at start/end
    const availableStations = [...db.stations];
    const trainStations = [];
    
    let fromStation = null;
    let toStation = null;
    
    if (optFrom) fromStation = availableStations.find(s => s.code === optFrom);
    if (optTo) toStation = availableStations.find(s => s.code === optTo);
    
    if (fromStation) {
        trainStations.push(fromStation);
        const idx = availableStations.indexOf(fromStation);
        if (idx > -1) availableStations.splice(idx, 1);
    }
    
    for (let i = 0; i < numStations - (fromStation ? 1 : 0) - (toStation ? 1 : 0); i++) {
        const idx = Math.floor(pseudoRand(i + 2) * availableStations.length);
        const st = availableStations.splice(idx, 1)[0];
        if (st) trainStations.push(st);
    }
    
    if (toStation) {
        trainStations.push(toStation);
        const idx = availableStations.indexOf(toStation);
        if (idx > -1) availableStations.splice(idx, 1);
    }

    // Sort intermediate stations by longitude to avoid path backtracking
    if (fromStation && toStation) {
        const intermediate = trainStations.slice(1, trainStations.length - 1);
        intermediate.sort((a, b) => a.lon - b.lon);
        trainStations.splice(1, trainStations.length - 2, ...intermediate);
    } else {
        trainStations.sort((a, b) => a.lon - b.lon);
    }

    const schedule = [];
    let currentDistance = 0;
    let currentH = 6 + Math.floor(pseudoRand(12) * 12); // Start between 06:00 and 18:00
    let currentM = Math.floor(pseudoRand(13) * 12) * 5; // 5 minute increments

    trainStations.forEach((st, idx) => {
        let arrTime = '';
        let depTime = '';

        if (idx === 0) {
            arrTime = 'Source';
            depTime = `${String(currentH).padStart(2, '0')}:${String(currentM).padStart(2, '0')}`;
        } else {
            // Add travel time: 45 to 120 minutes
            const travelTime = Math.floor(pseudoRand(idx * 3 + 1) * 75) + 45;
            currentM += travelTime;
            while (currentM >= 60) {
                currentM -= 60;
                currentH += 1;
                if (currentH >= 24) currentH -= 24;
            }
            arrTime = `${String(currentH).padStart(2, '0')}:${String(currentM).padStart(2, '0')}`;

            if (idx === trainStations.length - 1) {
                depTime = 'Destination';
            } else {
                // Halt time: 2 to 10 minutes
                const halt = Math.floor(pseudoRand(idx * 3 + 2) * 8) + 2;
                currentM += halt;
                while (currentM >= 60) {
                    currentM -= 60;
                    currentH += 1;
                    if (currentH >= 24) currentH -= 24;
                }
                depTime = `${String(currentH).padStart(2, '0')}:${String(currentM).padStart(2, '0')}`;
            }

            // Distance increment: 50 to 180 km
            currentDistance += Math.floor(pseudoRand(idx * 3 + 3) * 130) + 50;
        }

        schedule.push({
            stationCode: st.code,
            stationName: st.name,
            arrivalTime: arrTime,
            departureTime: depTime,
            distance: currentDistance,
            day: currentH < 6 ? 2 : 1,
            platform: String(Math.floor(pseudoRand(idx * 4) * 5) + 1)
        });
    });

    const classesPool = [["SL", "3A", "2A"], ["CC", "EC"], ["1A", "2A", "3A", "SL"], ["2A", "3A", "SL"]];
    const classes = classesPool[Math.floor(pseudoRand(15) * classesPool.length)];

    const runsOnPool = [
        ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"],
        ["Mon", "Wed", "Fri"],
        ["Tue", "Thu", "Sat"],
        ["Sun"]
    ];
    const runsOn = runsOnPool[Math.floor(pseudoRand(16) * runsOnPool.length)];

    const coachPosition = ["ENG"];
    if (classes.includes("EC")) {
        coachPosition.push("E1", "E2");
        const ccCount = Math.floor(pseudoRand(17) * 4) + 6;
        for (let i = 1; i <= ccCount; i++) coachPosition.push(`C${i}`);
    } else {
        if (classes.includes("1A")) coachPosition.push("H1");
        if (classes.includes("2A")) coachPosition.push("A1", "A2");
        if (classes.includes("3A")) {
            const ac3Count = Math.floor(pseudoRand(18) * 3) + 3;
            for (let i = 1; i <= ac3Count; i++) coachPosition.push(`B${i}`);
        }
        coachPosition.push("PC");
        if (classes.includes("SL")) {
            const slCount = Math.floor(pseudoRand(19) * 4) + 6;
            for (let i = 1; i <= slCount; i++) coachPosition.push(`S${i}`);
        }
    }
    coachPosition.push("GD");

    return {
        number: trainNo,
        name: `Express Train #${trainNo}`,
        from: schedule[0].stationCode,
        to: schedule[schedule.length - 1].stationCode,
        classes,
        runsOn,
        schedule,
        coachPosition,
        baseFare: {"SL": 400, "3A": 1100, "2A": 1600}
    };
}

// Helper to look up offline train or dynamically generate consistent schedule
function getTrainDetails(trainNo, optFrom = null, optTo = null) {
    const db = loadOfflineDb();
    let train = db.trains.find(t => t.number === trainNo);
    if (train) return train;

    if (dynamicTrainsCache.has(trainNo)) {
        return dynamicTrainsCache.get(trainNo);
    }

    const newTrain = generateDynamicTrain(trainNo, optFrom, optTo);
    dynamicTrainsCache.set(trainNo, newTrain);
    return newTrain;
}

// ----------------------------------------------------
// FAVORITES ENDPOINTS
// ----------------------------------------------------
app.get('/api/favorites', (req, res) => {
    res.json({ success: true, data: loadFavorites() });
});

app.post('/api/favorites/train', (req, res) => {
    const { number, name, from, to } = req.body;
    if (!number) return res.status(400).json({ error: 'Train number required' });

    const favs = loadFavorites();
    const index = favs.trains.findIndex(t => t.number === number);
    let action = '';

    if (index > -1) {
        favs.trains.splice(index, 1);
        action = 'removed';
    } else {
        favs.trains.push({ number, name, from, to });
        action = 'added';
    }

    if (saveFavorites(favs)) {
        res.json({ success: true, action, data: favs });
    } else {
        res.status(500).json({ error: 'Failed to save favorites' });
    }
});

app.post('/api/favorites/station', (req, res) => {
    const { code, name, state } = req.body;
    if (!code) return res.status(400).json({ error: 'Station code required' });

    const favs = loadFavorites();
    const index = favs.stations.findIndex(s => s.code === code);
    let action = '';

    if (index > -1) {
        favs.stations.splice(index, 1);
        action = 'removed';
    } else {
        favs.stations.push({ code, name, state });
        action = 'added';
    }

    if (saveFavorites(favs)) {
        res.json({ success: true, action, data: favs });
    } else {
        res.status(500).json({ error: 'Failed to save favorites' });
    }
});


// ----------------------------------------------------
// OFFLINE DIRECTORY SEARCH ENDPOINTS
// ----------------------------------------------------
app.get('/api/station/search', (req, res) => {
    const query = (req.query.q || '').trim().toUpperCase();
    if (!query) return res.json({ success: true, data: [] });

    const db = loadOfflineDb();
    const matches = db.stations.filter(s => 
        s.code.includes(query) || 
        s.name.toUpperCase().includes(query) ||
        s.state.toUpperCase().includes(query)
    );
    res.json({ success: true, data: matches });
});

app.get('/api/train/search', (req, res) => {
    const query = (req.query.q || '').trim().toUpperCase();
    if (!query) return res.json({ success: true, data: [] });

    const db = loadOfflineDb();
    const matches = db.trains.filter(t => 
        t.number.includes(query) || 
        t.name.toUpperCase().includes(query)
    );
    res.json({ success: true, data: matches.map(t => ({
        number: t.number,
        name: t.name,
        from: t.from,
        to: t.to,
        classes: t.classes
    })) });
});

app.get('/api/train/schedule/:trainNo', (req, res) => {
    const { trainNo } = req.params;
    if (!trainNo || trainNo.length !== 5 || isNaN(trainNo)) {
        return res.status(400).json({ error: 'Valid 5-digit Train Number is required' });
    }
    const train = getTrainDetails(trainNo);
    res.json({ success: true, data: train });
});

app.get('/api/train/between', (req, res) => {
    const fromCode = (req.query.from || '').trim().toUpperCase();
    const toCode = (req.query.to || '').trim().toUpperCase();
    
    if (!fromCode || !toCode) {
        return res.status(400).json({ error: 'Both from and to station codes are required' });
    }

    const db = loadOfflineDb();
    const results = [];

    for (const train of db.trains) {
        const fromIndex = train.schedule.findIndex(s => s.stationCode === fromCode);
        const toIndex = train.schedule.findIndex(s => s.stationCode === toCode);

        // Train must visit 'from' before 'to'
        if (fromIndex > -1 && toIndex > -1 && fromIndex < toIndex) {
            const fromStop = train.schedule[fromIndex];
            const toStop = train.schedule[toIndex];
            
            results.push({
                number: train.number,
                name: train.name,
                from: train.from,
                to: train.to,
                runsOn: train.runsOn,
                classes: train.classes,
                departure: fromStop.departureTime,
                arrival: toStop.arrivalTime,
                duration: calculateDuration(fromStop.departureTime, toStop.arrivalTime),
                distance: toStop.distance - fromStop.distance
            });
        }
    }

    // Dynamic Connecting Train Generator if no direct trains found
    if (results.length === 0) {
        const fromStation = db.stations.find(s => s.code === fromCode);
        const toStation = db.stations.find(s => s.code === toCode);

        if (fromStation && toStation) {
            // Generate train number based on character hash of from + to
            const hash = (fromCode.charCodeAt(0) + toCode.charCodeAt(0)) % 90 + 10;
            const trainNo = `125${hash}`;
            
            // Generate schedule dynamically and register in cache
            const dynTrain = getTrainDetails(trainNo, fromCode, toCode);
            
            const fromStop = dynTrain.schedule.find(s => s.stationCode === fromCode);
            const toStop = dynTrain.schedule.find(s => s.stationCode === toCode);

            if (fromStop && toStop) {
                results.push({
                    number: dynTrain.number,
                    name: `${fromStation.name} - ${toStation.name} Express`,
                    from: dynTrain.from,
                    to: dynTrain.to,
                    runsOn: dynTrain.runsOn,
                    classes: dynTrain.classes,
                    departure: fromStop.departureTime,
                    arrival: toStop.arrivalTime,
                    duration: calculateDuration(fromStop.departureTime, toStop.arrivalTime),
                    distance: toStop.distance - fromStop.distance
                });
            }
        }
    }

    res.json({ success: true, data: results });
});

function calculateDuration(dep, arr) {
    if (dep === 'Source' || arr === 'Destination') return 'N/A';
    try {
        const [depH, depM] = dep.split(':').map(Number);
        const [arrH, arrM] = arr.split(':').map(Number);
        
        let diffMins = (arrH * 60 + arrM) - (depH * 60 + depM);
        if (diffMins < 0) diffMins += 24 * 60; // Next day arrival
        
        const h = Math.floor(diffMins / 60);
        const m = diffMins % 60;
        return `${h}h ${m}m`;
    } catch {
        return 'N/A';
    }
}


// ----------------------------------------------------
// COGNITIVE TARIFFS AND LAYOUTS
// ----------------------------------------------------
app.get('/api/train/coach-position/:trainNo', (req, res) => {
    const { trainNo } = req.params;
    if (!trainNo || trainNo.length !== 5 || isNaN(trainNo)) {
        return res.status(400).json({ error: 'Valid 5-digit Train Number is required' });
    }
    const train = getTrainDetails(trainNo);

    res.json({
        success: true,
        data: {
            trainNo: train.number,
            name: train.name,
            platform: train.schedule[0]?.platform || '1',
            coaches: train.coachPosition || ["ENG", "GD", "S1", "S2", "PC", "B1", "GD"]
        }
    });
});

app.get('/api/train/fare', (req, res) => {
    const { trainNo, from, to } = req.query;
    if (!trainNo || !from || !to) {
        return res.status(400).json({ error: 'trainNo, from, and to are required' });
    }

    const train = getTrainDetails(trainNo);

    const fromStop = train.schedule.find(s => s.stationCode === from);
    const toStop = train.schedule.find(s => s.stationCode === to);

    if (!fromStop || !toStop) {
        return res.status(404).json({ error: 'Stations not on train route' });
    }

    const distance = Math.abs(toStop.distance - fromStop.distance);
    const fares = {};

    train.classes.forEach(cls => {
        let baseRate = 0.6; // Sleeper base rate per km
        if (cls === '3A') baseRate = 1.6;
        if (cls === '2A') baseRate = 2.4;
        if (cls === '1A') baseRate = 4.0;
        if (cls === 'CC') baseRate = 1.3;
        if (cls === 'EC') baseRate = 2.8;

        const baseFare = Math.max(50, Math.round(distance * baseRate));
        const resCharge = 40;
        const superfast = 30;
        const total = baseFare + resCharge + superfast;

        fares[cls] = {
            base: baseFare,
            reservation: resCharge,
            superfast: superfast,
            total: total
        };
    });

    res.json({
        success: true,
        data: {
            trainNo,
            trainName: train.name,
            from,
            to,
            distance,
            fares
        }
    });
});

app.get('/api/train/seat', (req, res) => {
    const { trainNo, from, to, date } = req.query;
    if (!trainNo || !from || !to) {
        return res.status(400).json({ error: 'trainNo, from, and to are required' });
    }

    // Dynamic but deterministic seeding based on trainNo and date
    const seed = parseInt(trainNo || '0') + (date ? date.replace(/-/g, '') : '2026');
    const pseudoRandom = (offset) => {
        const x = Math.sin(Number(seed) + offset) * 10000;
        return x - Math.floor(x);
    };

    const train = getTrainDetails(trainNo);
    const classes = train.classes;
    
    const availability = {};
    classes.forEach((cls, idx) => {
        const val = pseudoRandom(idx);
        if (val < 0.25) {
            availability[cls] = `WL ${Math.floor(val * 100) + 1}`;
        } else if (val < 0.4) {
            availability[cls] = `RAC ${Math.floor(val * 50) + 1}`;
        } else {
            availability[cls] = `AVAILABLE ${Math.floor(val * 80) + 5}`;
        }
    });

    res.json({
        success: true,
        data: {
            trainNo,
            from,
            to,
            date: date || 'Today',
            availability
        }
    });
});

app.get('/api/station/board/:stationCode', (req, res) => {
    const { stationCode } = req.params;
    const db = loadOfflineDb();
    
    const targetStation = db.stations.find(s => s.code === stationCode);
    if (!targetStation) {
        return res.status(404).json({ error: 'Station not found' });
    }

    // Scan default trains and dynamic trains in cache
    const board = [];
    const allTrains = [...db.trains, ...dynamicTrainsCache.values()];

    allTrains.forEach(train => {
        const stop = train.schedule.find(s => s.stationCode === stationCode);
        if (stop) {
            board.push({
                trainNo: train.number,
                trainName: train.name,
                arrivalTime: stop.arrivalTime,
                departureTime: stop.departureTime,
                platform: stop.platform,
                destination: train.to,
                origin: train.from,
                delay: Math.floor(Math.random() * 20) // Simulated slight delay
            });
        }
    });

    res.json({
        success: true,
        stationName: targetStation.name,
        data: board
    });
});


// ----------------------------------------------------
// DYNAMIC PNR ENDPOINT (SCRAPING + SIMULATOR FALLBACK)
// ----------------------------------------------------
app.get('/api/pnr/:pnrNumber', async (req, res) => {
    const { pnrNumber } = req.params;
    
    if (!pnrNumber || pnrNumber.length !== 10 || isNaN(pnrNumber)) {
        return res.status(400).json({ error: 'Valid 10-digit PNR is required' });
    }

    // Detect if we should use dry-run/simulation mode
    if (req.query.simulate === 'true' || pnrNumber.startsWith('999') || pnrNumber.startsWith('123')) {
        return res.json({
            success: true,
            pnr: pnrNumber,
            source: 'simulation',
            data: generateMockPnrData(pnrNumber)
        });
    }

    let browser;
    try {
        console.log(`[PNR] Initiating browser scrap for PNR: ${pnrNumber}`);
        browser = await puppeteer.launch({ 
            headless: 'new',
            args: ['--no-sandbox', '--disable-setuid-sandbox']
        });
        const page = await browser.newPage();
        
        await page.setViewport({ width: 1280, height: 800 });
        await page.setUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/118.0.0.0 Safari/537.36');

        const targetUrl = `https://www.confirmtkt.com/pnr-status/${pnrNumber}`;
        await page.goto(targetUrl, { waitUntil: 'networkidle0', timeout: 20000 });
        await new Promise(r => setTimeout(r, 2000)); // Allow hydration

        // Parse detailed PNR elements from ConfirmTkt HTML structures
        const pnrData = await page.evaluate(() => {
            const trainNameText = document.querySelector('.train-name')?.innerText.trim() || '';
            const statusText = document.querySelector('.pnr-status-text')?.innerText.trim() || '';
            const journeyDate = document.querySelector('.journey-date')?.innerText.trim() || '';
            
            // Extract passenger cards
            const passengerCards = document.querySelectorAll('.passenger-card, .passenger-list-item');
            const passengers = [];
            
            passengerCards.forEach((card, index) => {
                const bookingStatus = card.querySelector('.booking-status, .booking')?.innerText.trim() || 'CNF';
                const currentStatus = card.querySelector('.current-status, .status')?.innerText.trim() || 'CNF';
                passengers.push({
                    number: index + 1,
                    bookingStatus,
                    currentStatus,
                    coach: bookingStatus.split('/')[0] || 'S1',
                    seat: bookingStatus.split('/')[1] || '24'
                });
            });

            // If we extracted no passengers, create a default one
            if (passengers.length === 0 && statusText) {
                passengers.push({
                    number: 1,
                    bookingStatus: 'S1/24/CNF',
                    currentStatus: statusText.includes('Confirm') ? 'CNF' : statusText,
                    coach: 'S1',
                    seat: '24'
                });
            }

            const chartText = document.querySelector('.chart-status')?.innerText.trim() || 'Chart Not Prepared';
            const fromStn = document.querySelector('.from-station, .boarding-station')?.innerText.trim() || 'NDLS';
            const toStn = document.querySelector('.to-station, .destination-station')?.innerText.trim() || 'BPL';

            return { 
                trainName: trainNameText, 
                status: statusText || 'Confirmed', 
                journeyDate,
                chartStatus: chartText,
                from: fromStn,
                to: toStn,
                passengers
            };
        });

        // Ensure we got some valid data
        if (!pnrData.trainName || pnrData.trainName === 'Not Found') {
            throw new Error('ConfirmTkt page scraped but no train name found (possible block or invalid PNR)');
        }

        res.json({
            success: true,
            pnr: pnrNumber,
            source: 'confirmtkt-scrap',
            data: pnrData
        });

    } catch (error) {
        console.warn(`[PNR Scraper Warn] Online scraping failed. Falling back to high-fidelity local simulator. Reason:`, error.message);
        
        // Return simulated data
        res.json({
            success: true,
            pnr: pnrNumber,
            source: 'simulation-fallback',
            data: generateMockPnrData(pnrNumber)
        });
    } finally {
        if (browser) await browser.close();
    }
});

function generateMockPnrData(pnrNumber) {
    const db = loadOfflineDb();
    // Deterministic lookup based on PNR
    const trainIdx = Number(pnrNumber.slice(0, 3)) % db.trains.length;
    const train = db.trains[trainIdx] || db.trains[0];
    
    const passengerCount = (Number(pnrNumber.slice(3, 4)) % 4) + 1;
    const passengers = [];
    const isConfirmed = Number(pnrNumber) % 3 !== 0;

    for (let i = 0; i < passengerCount; i++) {
        const bStatus = isConfirmed ? `S2/${10 + i * 2}/CNF` : `WL/${15 + i}`;
        const cStatus = isConfirmed ? 'CNF' : `WL/${10 + i}`;
        passengers.push({
            number: i + 1,
            bookingStatus: bStatus,
            currentStatus: cStatus,
            coach: isConfirmed ? 'S2' : 'WL',
            seat: isConfirmed ? String(10 + i * 2) : String(10 + i)
        });
    }

    const journeyDate = new Date();
    journeyDate.setDate(journeyDate.getDate() + (Number(pnrNumber.slice(4, 6)) % 15));
    const formattedDate = journeyDate.toLocaleDateString('en-IN', { day: '2-digit', month: '2-digit', year: 'numeric' }).replace(/\//g, '-');

    return {
        trainName: `${train.number} - ${train.name}`,
        status: isConfirmed ? 'Confirmed' : 'Waitlisted',
        journeyDate: formattedDate,
        chartStatus: isConfirmed ? 'Chart Prepared' : 'Chart Not Prepared',
        from: train.schedule[0].stationCode,
        to: train.schedule[train.schedule.length - 1].stationCode,
        passengers
    };
}


// ----------------------------------------------------
// DYNAMIC RUNNING STATUS (SCRAPING + SIMULATOR FALLBACK)
// ----------------------------------------------------
app.get('/api/train/live/:trainNo', async (req, res) => {
    const { trainNo } = req.params;

    if (!trainNo || trainNo.length !== 5 || isNaN(trainNo)) {
        return res.status(400).json({ error: 'Valid 5-digit Train Number is required' });
    }

    // Fast simulation check
    if (req.query.simulate === 'true') {
        const sim = getSimulatedRunningStatus(trainNo);
        if (sim) {
            return res.json({ success: true, trainNo, source: 'simulation', data: sim });
        } else {
            return res.status(404).json({ error: 'Train running status simulation not possible' });
        }
    }

    let browser;
    try {
        console.log(`[Running Status] Scraping live status for Train: ${trainNo}`);
        browser = await puppeteer.launch({ 
            headless: 'new',
            args: ['--no-sandbox', '--disable-setuid-sandbox']
        });
        const page = await browser.newPage();
        await page.setViewport({ width: 1280, height: 800 });
        await page.setUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/118.0.0.0 Safari/537.36');

        const targetUrl = `https://www.confirmtkt.com/train-running-status/${trainNo}`;
        await page.goto(targetUrl, { waitUntil: 'networkidle0', timeout: 20000 });
        await new Promise(r => setTimeout(r, 2000));

        // Evaluate the page content. Parse script tag or fallback to DOM selectors
        const runData = await page.evaluate(() => {
            // 1. Try to parse embedded window.data or var data script tag
            const scripts = Array.from(document.querySelectorAll('script'));
            let rawData = null;
            for (const script of scripts) {
                const text = script.textContent;
                if (text.includes('var data =') || text.includes('window.data =')) {
                    const match = text.match(/var data\s*=\s*({.*?});/s) || text.match(/window\.data\s*=\s*({.*?});/s);
                    if (match) {
                        try {
                            rawData = JSON.parse(match[1]);
                            break;
                        } catch (e) {
                            // ignore and try next
                        }
                    }
                }
            }

            if (rawData) {
                const currentPosition = rawData.CurrentPosition || rawData.Status || `Train is at ${rawData.CurrentStationName || 'Station'}`;
                const delay = parseInt(rawData.DelayInMinutes || 0);
                const lastUpdated = rawData.LastUpdatedTime || 'Just now';
                
                const routeProgress = (rawData.TrainRoute || []).map(stop => ({
                    stationName: stop.StationName,
                    stationCode: stop.StationCode,
                    arrivalTime: stop.ScheduleArrival || stop.ArrivalTime || 'Source',
                    departureTime: stop.ScheduleDeparture || stop.DepartureTime || 'Destination',
                    expectedArrival: stop.ActualArrival,
                    expectedDeparture: stop.ActualDeparture,
                    platform: stop.PlatformNo || '1',
                    status: stop.IsPassed ? 'passed' : (stop.IsCurrent ? 'active' : 'upcoming')
                }));

                return {
                    currentPosition,
                    delay,
                    lastUpdated,
                    routeProgress
                };
            }

            // 2. Fallback to DOM selectors
            const currentPositionEl = document.querySelector('.current-position, .train-status-msg, .status-msg');
            const currentPosition = currentPositionEl ? currentPositionEl.innerText.trim() : '';
            
            const delayEl = document.querySelector('.delay-text, .delay-info');
            let delay = 0;
            if (delayEl) {
                const text = delayEl.innerText.toLowerCase();
                const match = text.match(/(\d+)\s*min/);
                if (match) delay = parseInt(match[1]);
                else if (text.includes('right time') || text.includes('no delay')) delay = 0;
            }

            const lastUpdatedEl = document.querySelector('.last-update, .updated-time');
            const lastUpdated = lastUpdatedEl ? lastUpdatedEl.innerText.trim() : 'Just now';

            // Scrape stations stoppage cards
            const stationElements = document.querySelectorAll('.station-list-item, .running-status-station');
            const routeProgress = [];

            stationElements.forEach(el => {
                const name = el.querySelector('.station-name')?.innerText.trim() || '';
                const code = el.querySelector('.station-code')?.innerText.trim() || '';
                const arr = el.querySelector('.arrival-time, .arr-time')?.innerText.trim() || '';
                const dep = el.querySelector('.departure-time, .dep-time')?.innerText.trim() || '';
                const platform = el.querySelector('.platform-no, .platform')?.innerText.trim() || '1';
                const status = el.classList.contains('passed') ? 'passed' : 'upcoming';

                if (name || code) {
                    routeProgress.push({
                        stationName: name,
                        stationCode: code || name.split('-')[0].trim(),
                        arrivalTime: arr,
                        departureTime: dep,
                        platform,
                        status
                    });
                }
            });

            return {
                currentPosition,
                delay,
                lastUpdated,
                routeProgress
            };
        });

        // Validate scraper payload
        if (!runData.routeProgress || runData.routeProgress.length === 0) {
            throw new Error('ConfirmTkt page scraped but no route data found');
        }

        res.json({
            success: true,
            trainNo,
            source: 'confirmtkt-scrap',
            data: runData
        });

    } catch (err) {
        console.warn(`[Live Status Scraper Warn] Online fetch failed for ${trainNo}. Falling back to simulation.`, err.message);
        const sim = getSimulatedRunningStatus(trainNo);
        if (sim) {
            res.json({
                success: true,
                trainNo,
                source: 'simulation-fallback',
                data: sim
            });
        } else {
            res.status(500).json({ error: 'Failed to retrieve running status.' });
        }
    } finally {
        if (browser) await browser.close();
    }
});

// Time-based running status simulator
function getSimulatedRunningStatus(trainNo) {
    const train = getTrainDetails(trainNo);
    if (!train) return null;

    const schedule = train.schedule;
    const now = new Date();
    const currentMinutes = now.getHours() * 60 + now.getMinutes();

    let currentPosition = '';
    let delay = 12; // Static realistic delay in mins
    let activeIndex = 0;
    
    // Find where the train is based on scheduled times
    const parseTime = (tStr) => {
        if (!tStr || tStr === 'Source' || tStr === 'Destination') return null;
        const [h, m] = tStr.split(':').map(Number);
        return h * 60 + m;
    };

    let found = false;
    for (let i = 0; i < schedule.length; i++) {
        const stop = schedule[i];
        const stopDep = parseTime(stop.departureTime);
        const stopArr = parseTime(stop.arrivalTime);

        const depTime = stopDep !== null ? stopDep : stopArr;
        const arrTime = stopArr !== null ? stopArr : stopDep;

        if (currentMinutes <= arrTime) {
            activeIndex = i;
            currentPosition = i === 0 
                ? `Train is at source station ${schedule[0].stationName}`
                : `En route to ${stop.stationName}, expected arrival ${stop.arrivalTime}`;
            found = true;
            break;
        } else if (stopDep && currentMinutes <= stopDep) {
            activeIndex = i;
            currentPosition = `Currently halted at ${stop.stationName}`;
            found = true;
            break;
        }
    }

    if (!found) {
        // Train has completed its journey
        activeIndex = schedule.length - 1;
        currentPosition = `Reached destination ${schedule[schedule.length - 1].stationName}`;
        delay = 0;
    }

    const routeProgress = schedule.map((stop, idx) => {
        let status = 'upcoming';
        let actArr = stop.arrivalTime;
        let actDep = stop.departureTime;

        if (idx < activeIndex) {
            status = 'passed';
        } else if (idx === activeIndex) {
            status = 'active';
        }

        // Apply delay calculations to expected time
        const addDelay = (timeStr, d) => {
            if (!timeStr || timeStr === 'Source' || timeStr === 'Destination') return timeStr;
            const [h, m] = timeStr.split(':').map(Number);
            let total = h * 60 + m + d;
            if (total >= 1440) total -= 1440;
            const resH = String(Math.floor(total / 60)).padStart(2, '0');
            const resM = String(total % 60).padStart(2, '0');
            return `${resH}:${resM}`;
        };

        return {
            stationName: stop.stationName,
            stationCode: stop.stationCode,
            arrivalTime: stop.arrivalTime,
            departureTime: stop.departureTime,
            expectedArrival: addDelay(stop.arrivalTime, delay),
            expectedDeparture: addDelay(stop.departureTime, delay),
            platform: stop.platform,
            status
        };
    });

    return {
        currentPosition,
        delay,
        lastUpdated: 'Just now',
        routeProgress
    };
}


// ----------------------------------------------------
// AI ASSISTANT / CHAT CONCIERGE ENDPOINT
// ----------------------------------------------------
app.post('/api/ai/chat', async (req, res) => {
    const { message, history } = req.body;
    if (!message) return res.status(400).json({ error: 'Message content required' });

    const API_KEY = process.env.GEMINI_API_KEY;

    if (API_KEY) {
        try {
            console.log('[AI] Querying Google Gemini API...');
            
            // Format prompt with local system guidelines and dataset context
            const db = loadOfflineDb();
            const trainNames = db.trains.map(t => `${t.number} (${t.name})`).join(', ');
            
            const systemInstruction = `
You are the Quantum Rail Travel Concierge, a helpful, polite, and extremely knowledgeable AI travel assistant for Indian Railways.
You have access to a local offline database containing the following trains: ${trainNames}.
Help the user plan their journey, explain railway terminology (RAC, WL, PNR, Tatkal), explain seat classes (1A, 2A, 3A, SL, CC, EC), and calculate fares or schedules.
Keep your responses concise, highly readable (using bullet points and tables where appropriate), and polite.
Do not make up fake schedules for the listed trains; refer to the local database information.
`;

            const contents = [
                { role: 'user', parts: [{ text: systemInstruction }] },
                ...(history || []).map(h => ({
                    role: h.sender === 'user' ? 'user' : 'model',
                    parts: [{ text: h.text }]
                })),
                { role: 'user', parts: [{ text: message }] }
            ];

            const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${API_KEY}`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ contents })
            });

            const json = await response.json();
            if (json.candidates && json.candidates[0]?.content?.parts[0]?.text) {
                return res.json({
                    success: true,
                    reply: json.candidates[0].content.parts[0].text
                });
            } else {
                console.error('Gemini API returned unexpected format:', JSON.stringify(json));
                throw new Error('Unexpected API format');
            }

        } catch (err) {
            console.error('[AI Warning] Gemini fetch failed, falling back to Local NLP engine:', err.message);
        }
    }

    // Default Fallback: Smart local NLP rule-matching engine
    const reply = executeLocalNlp(message);
    res.json({ success: true, reply });
});

// Rule-based Natural Language Processing engine
function executeLocalNlp(msg) {
    const text = msg.toLowerCase().trim();
    const db = loadOfflineDb();

    // 1. PNR pattern match
    const pnrMatch = text.match(/\b\d{10}\b/);
    if (pnrMatch) {
        return `I detected that you are asking about PNR status for **${pnrMatch[0]}**. You can check this instantly in the **PNR Tracker** tab, or I can tell you that it is currently being processed on our servers! You can use our sidebar dashboard to track details of passengers, booking codes, and chart prep alerts.`;
    }

    // 2. Train running status match
    const trainStatusMatch = text.match(/status of (\d{5})|running status of (\d{5})|(\d{5}) status/);
    if (trainStatusMatch) {
        const trainNo = trainStatusMatch[1] || trainStatusMatch[2] || trainStatusMatch[3];
        const train = db.trains.find(t => t.number === trainNo);
        if (train) {
            return `Checking live status for **${train.number} - ${train.name}**...
This train departs from **${train.from}** and terminates at **${train.to}**. 
According to the local schedule, the train runs on: *${train.runsOn.join(', ')}*.
You can track its live visual progress and map coordinates in the **Live Train Status** tab!`;
        }
        return `I see you are querying about train **${trainNo}**. You can track live positions for any 5-digit train number in the **Live Train Status** tab!`;
    }

    // 3. Station to Station query
    if (text.includes('trains between') || text.includes('from') && text.includes('to')) {
        let fromCode = '';
        let toCode = '';
        
        // Extract words that might be codes
        const words = text.toUpperCase().replace(/[^A-Z\s]/g, '').split(/\s+/);
        const codesInDb = db.stations.map(s => s.code);
        
        const detectedCodes = words.filter(w => codesInDb.includes(w));
        if (detectedCodes.length >= 2) {
            fromCode = detectedCodes[0];
            toCode = detectedCodes[1];
        }

        if (fromCode && toCode) {
            const results = [];
            db.trains.forEach(t => {
                const fromIdx = t.schedule.findIndex(s => s.stationCode === fromCode);
                const toIdx = t.schedule.findIndex(s => s.stationCode === toCode);
                if (fromIdx > -1 && toIdx > -1 && fromIdx < toIdx) {
                    results.push(`- **${t.number}** ${t.name} (Departs ${t.schedule[fromIdx].departureTime})`);
                }
            });

            if (results.length > 0) {
                return `Here are the trains found between **${fromCode}** and **${toCode}** in our database:
${results.join('\n')}
For full details, including booking fares and classes, please check the **Find Trains** tab.`;
            } else {
                return `I found the station codes **${fromCode}** and **${toCode}**, but there are no direct trains connecting them in our local offline database. Try searching for **NDLS** (New Delhi) to **BCT** (Mumbai Central) to see a sample schedule!`;
            }
        }
    }

    // 4. Basic greetings and info
    if (text.includes('hello') || text.includes('hi ') || text.startsWith('hi')) {
        return `Hello! I am your **Quantum Rail Assistant**. 🌌
I can help you search trains, check PNRs, estimate fares, and explain Indian Railway terminology.
Try asking me questions like:
- *"What are the trains between NDLS and BCT?"*
- *"Show schedule of train 12001"*
- *"What does RAC and WL stand for?"*`;
    }

    if (text.includes('wl') || text.includes('waitlist') || text.includes('waiting list')) {
        return `**Waiting List (WL)** in Indian Railways indicates that your ticket is not confirmed yet. 
- If other passengers cancel their confirmed tickets, your waitlist number will drop.
- **GNWL** (General Waitlist) has the highest chances of confirmation.
- **RLWL** (Remote Location Waitlist) and **PQWL** (Pooled Quota Waitlist) have lower confirmation probabilities.
You can monitor PNR changes instantly using our **PNR Tracker** tab.`;
    }

    if (text.includes('rac')) {
        return `**RAC (Reservation Against Cancellation)** means you are allocated a split seat (half-berth) to share with another RAC passenger.
- It guarantees that you can board the train and travel.
- If a confirmed passenger cancels or chart preparation finds empty berths, one RAC ticket gets promoted to a full confirmed berth!`;
    }

    if (text.includes('tatkal')) {
        return `**Tatkal Ticket Booking** is a premium emergency booking quota.
- Open timings: **10:00 AM** daily for AC classes, and **11:00 AM** for Non-AC classes (sleeper, etc.) for trains departing the next day.
- Tatkal tickets carry high booking charges and have no refund value on cancellation.`;
    }

    return `I am here to assist you with Indian Railways travel! 🚄 
If you specify a 10-digit PNR (e.g. 1234567890) or a 5-digit train number (e.g. 12001), I will look it up in our APIs.
You can also use our specialized tabs on the left dashboard to access the **Live Map**, check the **Coach Layout**, calculate **Fares**, or view the **Live Station Board**.`;
}


// Start Server
app.listen(PORT, () => {
    console.log(`=============================================================`);
    console.log(` Quantum Rail Server running on http://localhost:${PORT}`);
    console.log(` Offline timetable loaded: ${loadOfflineDb().trains.length} trains, ${loadOfflineDb().stations.length} stations.`);
    console.log(` Press Ctrl+C to terminate.`);
    console.log(`=============================================================`);
});