// Global state variables
let activeTab = 'dashboard';
let map = null;
let routeLine = null;
let stationMarkersGroup = null;
let trainMarker = null;

let isSimulateMode = false; // Default to online mode
let geminiApiKey = '';
let favorites = { trains: [], stations: [] };

// Refresh timers
let pnrIntervalId = null;
let liveIntervalId = null;
let refreshTimeLeft = 60;
let refreshRingTotal = 100.53; // 2 * PI * r (r=16)

// Web Speech API Voice Recognition setup
let recognition = null;
if ('webkitSpeechRecognition' in window || 'SpeechRecognition' in window) {
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    recognition = new SpeechRecognition();
    recognition.continuous = false;
    recognition.interimResults = false;
    recognition.lang = 'en-IN';
}

// ----------------------------------------------------
// INITIALIZATION
// ----------------------------------------------------
document.addEventListener('DOMContentLoaded', () => {
    // Load local settings
    loadSettings();

    // Initialize Lucide Icons
    lucide.createIcons();

    // Start Clock
    startClock();

    // Setup Sidebar Nav Links
    document.querySelectorAll('.nav-menu .nav-item').forEach(item => {
        item.addEventListener('click', (e) => {
            e.preventDefault();
            const tabId = item.getAttribute('data-tab');
            switchTab(tabId);
        });
    });

    // Auto-suggestions inputs mapping
    setupSuggestions('live-train-input', 'live-suggestions', 'train', (train) => {
        document.getElementById('live-train-input').value = `${train.number} - ${train.name}`;
    });
    setupSuggestions('find-from-input', 'find-from-suggestions', 'station', (station) => {
        document.getElementById('find-from-input').value = `${station.code} - ${station.name}`;
    });
    setupSuggestions('find-to-input', 'find-to-suggestions', 'station', (station) => {
        document.getElementById('find-to-input').value = `${station.code} - ${station.name}`;
    });
    setupSuggestions('board-station-input', 'board-suggestions', 'station', (station) => {
        document.getElementById('board-station-input').value = `${station.code} - ${station.name}`;
    });
    setupSuggestions('coach-train-input', 'coach-suggestions', 'train', (train) => {
        document.getElementById('coach-train-input').value = train.number;
    });

    // Search Buttons Click Handlers
    document.getElementById('pnr-search-btn').addEventListener('click', handlePnrSearch);
    document.getElementById('pnr-input').addEventListener('keypress', (e) => { if (e.key === 'Enter') handlePnrSearch(); });

    document.getElementById('live-search-btn').addEventListener('click', handleLiveSearch);
    document.getElementById('live-train-input').addEventListener('keypress', (e) => { if (e.key === 'Enter') handleLiveSearch(); });

    document.getElementById('find-trains-btn').addEventListener('click', handleFindTrains);
    document.getElementById('swap-stations-btn').addEventListener('click', swapSearchStations);

    document.getElementById('board-search-btn').addEventListener('click', handleBoardSearch);
    document.getElementById('board-station-input').addEventListener('keypress', (e) => { if (e.key === 'Enter') handleBoardSearch(); });

    document.getElementById('coach-search-btn').addEventListener('click', handleCoachSearch);
    document.getElementById('coach-train-input').addEventListener('keypress', (e) => { if (e.key === 'Enter') handleCoachSearch(); });

    // AI Chat Concierge Buttons
    document.getElementById('chat-send-btn').addEventListener('click', submitChat);
    document.getElementById('chat-input').addEventListener('keypress', (e) => { if (e.key === 'Enter') submitChat(); });
    
    if (recognition) {
        document.getElementById('voice-search-btn').addEventListener('click', toggleVoiceRecognition);
        recognition.onstart = () => {
            document.getElementById('voice-search-btn').classList.add('listening');
            document.getElementById('chat-input').placeholder = 'Listening... Speak now.';
        };
        recognition.onend = () => {
            document.getElementById('voice-search-btn').classList.remove('listening');
            document.getElementById('chat-input').placeholder = 'Type a message, or speak to query trains...';
        };
        recognition.onresult = (event) => {
            const transcript = event.results[0][0].transcript;
            document.getElementById('chat-input').value = transcript;
            submitChat();
        };
        recognition.onerror = (err) => {
            console.error('Speech recognition error:', err);
            document.getElementById('voice-search-btn').classList.remove('listening');
        };
    } else {
        document.getElementById('voice-search-btn').style.display = 'none';
    }

    // Modal settings controllers
    const settingsModal = document.getElementById('settings-modal');
    document.getElementById('open-settings-btn').addEventListener('click', () => {
        document.getElementById('settings-offline-toggle').checked = isSimulateMode;
        document.getElementById('settings-gemini-key').value = geminiApiKey;
        settingsModal.classList.add('active');
    });
    document.getElementById('close-settings-btn').addEventListener('click', () => settingsModal.classList.remove('active'));
    document.getElementById('save-settings-btn').addEventListener('click', saveSettings);
    document.getElementById('test-notifications-btn').addEventListener('click', sendTestNotification);
    document.getElementById('notification-toggle-btn').addEventListener('click', requestNotificationPermission);

    // Initial Database loading for Dashboard
    loadFavoritesList();
    loadDashboardTrainDirectory();
});

// Switch Sidebar tabs view panel
function switchTab(tabId) {
    activeTab = tabId;
    
    // Toggle navigation buttons
    document.querySelectorAll('.nav-menu .nav-item').forEach(item => {
        if (item.getAttribute('data-tab') === tabId) {
            item.classList.add('active');
        } else {
            item.classList.remove('active');
        }
    });

    // Toggle Content Panes
    document.querySelectorAll('.content-pane .tab-content').forEach(pane => {
        if (pane.id === `tab-${tabId}`) {
            pane.classList.add('active');
        } else {
            pane.classList.remove('active');
        }
    });

    // Change Header titles
    const titles = {
        dashboard: { title: 'Quantum Dashboard', subtitle: 'Real-time railway operations hub' },
        pnr: { title: 'PNR Tracker Code', subtitle: 'Check waitlist confirmation statistics' },
        live: { title: 'Live Running Tracker', subtitle: 'Locate train coordinates in real time' },
        find: { title: 'Search Trains', subtitle: 'Calculate class fares and seats between stations' },
        board: { title: 'Live Station Board', subtitle: 'Up-to-the-minute station arrivals and departures' },
        coach: { title: 'Coach Position & Platforms', subtitle: 'Visual layouts and station platforms' },
        map: { title: 'Interactive Route Map', subtitle: 'Geographical tracking polyline' },
        ai: { title: 'AI Travel Concierge', subtitle: 'Voice queries and chatbot guidance' },
        favorites: { title: 'Starred Favorites', subtitle: 'Direct links to your saved routes' }
    };

    const header = titles[tabId] || titles.dashboard;
    document.getElementById('active-tab-title').innerText = header.title;
    document.getElementById('active-tab-subtitle').innerText = header.subtitle;

    // Trigger map load if active tab is Map
    if (tabId === 'map') {
        setTimeout(initLeafletMap, 100);
    }

    // Reset intervals if leaving trackers
    if (tabId !== 'pnr' && pnrIntervalId) clearInterval(pnrIntervalId);
    if (tabId !== 'live' && liveIntervalId) clearInterval(liveIntervalId);
}

// Digital clock ticking
function startClock() {
    const updateTime = () => {
        const d = new Date();
        document.getElementById('live-time').innerText = d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    };
    updateTime();
    setInterval(updateTime, 1000);
}


// ----------------------------------------------------
// AUTO SUGGESTIONS DIRECTORIES INPUT
// ----------------------------------------------------
function setupSuggestions(inputId, suggestionBoxId, type, onSelect) {
    const input = document.getElementById(inputId);
    const box = document.getElementById(suggestionBoxId);

    input.addEventListener('input', async () => {
        const val = input.value.trim();
        if (val.length < 2) {
            box.style.display = 'none';
            return;
        }

        const endpoint = type === 'train' ? '/api/train/search' : '/api/station/search';
        try {
            const response = await fetch(`${endpoint}?q=${encodeURIComponent(val)}`);
            const res = await response.json();

            if (res.success && res.data.length > 0) {
                box.innerHTML = '';
                res.data.forEach(item => {
                    const el = document.createElement('div');
                    el.className = 'suggestion-item';
                    
                    const label = type === 'train' 
                        ? `<strong>${item.number}</strong> - ${item.name}`
                        : `<strong>${item.code}</strong> - ${item.name} (${item.state})`;

                    el.innerHTML = label;
                    el.addEventListener('click', () => {
                        onSelect(item);
                        box.style.display = 'none';
                    });
                    box.appendChild(el);
                });
                box.style.display = 'block';
            } else {
                box.style.display = 'none';
            }
        } catch (err) {
            console.error('Auto suggestion load failed:', err);
        }
    });

    // Close suggestion list on clicking outside
    document.addEventListener('click', (e) => {
        if (e.target !== input && e.target !== box) {
            box.style.display = 'none';
        }
    });
}


// ----------------------------------------------------
// PNR SEARCH TRACKING
// ----------------------------------------------------
async function handlePnrSearch() {
    const pnr = document.getElementById('pnr-input').value.trim();
    if (pnr.length !== 10 || isNaN(pnr)) {
        alert('Please enter a valid 10-digit numeric PNR code.');
        return;
    }

    const resultsArea = document.getElementById('pnr-result-area');
    resultsArea.innerHTML = `<div class="glass-card"><div class="card-body empty-msg">Loading PNR data from server... Please wait.<div class="typing-loader"><span></span><span></span><span></span></div></div></div>`;
    resultsArea.classList.remove('hidden');

    try {
        const response = await fetch(`/api/pnr/${pnr}?simulate=${isSimulateMode}`);
        const res = await response.json();

        if (res.success && res.data) {
            renderPnrResult(res.pnr, res.data, res.source);
            startPnrAutoRefresh(res.pnr);
        } else {
            resultsArea.innerHTML = `<div class="glass-card"><div class="card-body error empty-msg">Failed to query PNR details: ${res.error || 'Unknown network error'}. Please try again later.</div></div>`;
        }
    } catch (err) {
        resultsArea.innerHTML = `<div class="glass-card"><div class="card-body error empty-msg">Fetch error connecting to server API.</div></div>`;
    }
}

function renderPnrResult(pnr, data, source) {
    const isChartPrepared = data.chartStatus === 'Chart Prepared';
    const isConfirmed = data.status === 'Confirmed' || data.status.toLowerCase().includes('cnf') || data.status.toLowerCase().includes('confirm');
    
    let chartClass = isChartPrepared ? 'success' : 'warning';
    let statusClass = isConfirmed ? 'success' : 'warning';

    let tableRows = '';
    data.passengers.forEach(p => {
        const pCnf = p.currentStatus === 'CNF' || p.currentStatus.toLowerCase().includes('cnf') || p.currentStatus.toLowerCase().includes('confirm');
        const badge = pCnf ? 'success' : 'warning';
        tableRows += `
            <tr>
                <td>Passenger ${p.number}</td>
                <td><span class="badge ${badge}">${p.bookingStatus}</span></td>
                <td><span class="badge ${badge}">${p.currentStatus}</span></td>
                <td>${p.coach || 'N/A'}</td>
                <td>${p.seat || 'N/A'}</td>
            </tr>
        `;
    });

    const html = `
        <div class="pnr-header-card">
            <div class="flex-row justify-between align-center margin-bottom-md">
                <div>
                    <h2 class="logo-title" style="font-size: 1.4rem;">${data.trainName}</h2>
                    <span class="muted-text">PNR Number: <strong>${pnr}</strong> | Source: ${source.toUpperCase()}</span>
                </div>
                <div>
                    <span class="badge ${chartClass}">${data.chartStatus}</span>
                </div>
            </div>
            <hr class="divider margin-bottom-md">
            <div class="info-grid">
                <div class="info-item">
                    <label>Journey Date</label>
                    <span>${data.journeyDate}</span>
                </div>
                <div class="info-item">
                    <label>Boarding Station</label>
                    <span>${data.from}</span>
                </div>
                <div class="info-item">
                    <label>Destination Station</label>
                    <span>${data.to}</span>
                </div>
                <div class="info-item">
                    <label>Overall Status</label>
                    <span class="badge ${statusClass}">${data.status}</span>
                </div>
            </div>
        </div>

        <div class="glass-card">
            <div class="card-header border-bottom">
                <h3>Passenger Status Directory</h3>
            </div>
            <div class="card-body no-padding">
                <div class="table-responsive">
                    <table class="data-table">
                        <thead>
                            <tr>
                                <th>Passenger No</th>
                                <th>Booking Status</th>
                                <th>Current Status</th>
                                <th>Coach</th>
                                <th>Berth No</th>
                            </tr>
                        </thead>
                        <tbody>
                            ${tableRows}
                        </tbody>
                    </table>
                </div>
            </div>
        </div>
    `;

    document.getElementById('pnr-result-area').innerHTML = html;
}

function startPnrAutoRefresh(pnr) {
    if (pnrIntervalId) clearInterval(pnrIntervalId);
    
    const refreshContainer = document.getElementById('pnr-refresh-container');
    const secondsLabel = document.getElementById('pnr-refresh-seconds');
    const circle = refreshContainer.querySelector('.progress-ring__circle');
    
    refreshContainer.classList.remove('hidden');
    refreshTimeLeft = 60;
    
    const setCircleOffset = (pct) => {
        const offset = refreshRingTotal - (pct / 100) * refreshRingTotal;
        circle.style.strokeDashoffset = offset;
    };
    
    setCircleOffset(100);
    secondsLabel.innerText = '60s';

    pnrIntervalId = setInterval(async () => {
        refreshTimeLeft--;
        secondsLabel.innerText = `${refreshTimeLeft}s`;
        setCircleOffset((refreshTimeLeft / 60) * 100);

        if (refreshTimeLeft <= 0) {
            refreshTimeLeft = 60;
            setCircleOffset(100);
            
            // Trigger API refresh
            try {
                const response = await fetch(`/api/pnr/${pnr}?simulate=${isSimulateMode}`);
                const res = await response.json();
                if (res.success && res.data) {
                    // Check if status changed for Push Notification alert
                    const oldStatus = document.querySelector('.info-item span.badge')?.innerText || '';
                    if (oldStatus && oldStatus !== res.data.status) {
                        sendPushNotification('Quantum Rail PNR Update Alert!', `PNR ${pnr} has updated from "${oldStatus}" to "${res.data.status}".`);
                    }
                    renderPnrResult(res.pnr, res.data, res.source);
                }
            } catch (err) {
                console.error('PNR refresh error:', err);
            }
        }
    }, 1000);
}


// ----------------------------------------------------
// LIVE STATUS INQUIRY & TRACKING
// ----------------------------------------------------
async function handleLiveSearch() {
    const inputVal = document.getElementById('live-train-input').value.trim();
    const trainNo = inputVal.split('-')[0].trim();

    if (trainNo.length !== 5 || isNaN(trainNo)) {
        alert('Please select or input a valid 5-digit Train Number.');
        return;
    }

    const resultsArea = document.getElementById('live-result-area');
    resultsArea.innerHTML = `<div class="glass-card"><div class="card-body empty-msg">Tracking train running coordinates...<div class="typing-loader"><span></span><span></span><span></span></div></div></div>`;
    resultsArea.classList.remove('hidden');

    try {
        const response = await fetch(`/api/train/live/${trainNo}?simulate=${isSimulateMode}`);
        const res = await response.json();

        if (res.success && res.data) {
            renderLiveStatus(res.trainNo, res.data, res.source);
            startLiveAutoRefresh(res.trainNo);
            
            // Plot on Leaflet map if map coords are present
            plotTrainRouteOnMap(res.trainNo, res.data.routeProgress);
        } else {
            resultsArea.innerHTML = `<div class="glass-card"><div class="card-body error empty-msg">Failed to track train: ${res.error || 'Details not available'}.</div></div>`;
        }
    } catch (err) {
        resultsArea.innerHTML = `<div class="glass-card"><div class="card-body error empty-msg">Error contacting backend server APIs.</div></div>`;
    }
}

function renderLiveStatus(trainNo, data, source) {
    const isDelayed = data.delay > 0;
    const delayClass = isDelayed ? 'error' : 'success';
    const delayText = isDelayed ? `Late by ${data.delay} Mins` : 'Running on Time';

    let timelineItems = '';
    data.routeProgress.forEach(stop => {
        let statusClass = stop.status; // passed, active, upcoming
        let timeClass = stop.status === 'passed' ? 'muted-text' : '';
        let isDelayedTime = isDelayed && stop.status !== 'passed';
        
        timelineItems += `
            <div class="timeline-item ${statusClass}" onclick="focusStationOnMap('${stop.stationCode}')" style="cursor:pointer;">
                <div class="timeline-badge"></div>
                <div class="timeline-content">
                    <div class="timeline-stn-info">
                        <h4 class="${timeClass}">${stop.stationCode} - ${stop.stationName}</h4>
                        <span>Scheduled Platform No: <span class="platform-pill">${stop.platform || '1'}</span></span>
                    </div>
                    <div class="timeline-time-info">
                        <div class="time-box">
                            <label>Arrival</label>
                            <span class="${timeClass} ${isDelayedTime ? 'delayed' : 'on-time'}">${stop.expectedArrival || stop.arrivalTime}</span>
                        </div>
                        <div class="time-box">
                            <label>Departure</label>
                            <span class="${timeClass} ${isDelayedTime ? 'delayed' : 'on-time'}">${stop.expectedDeparture || stop.departureTime}</span>
                        </div>
                    </div>
                </div>
            </div>
        `;
    });

    const isFav = favorites.trains.some(t => t.number === trainNo);
    const starColor = isFav ? '#ffd700' : 'rgba(255,255,255,0.2)';

    const html = `
        <div class="pnr-header-card">
            <div class="flex-row justify-between align-center margin-bottom-md">
                <div>
                    <h2 class="logo-title" style="font-size: 1.4rem; display: flex; align-items: center; gap: 8px;">
                        Train No: ${trainNo}
                        <button class="star-btn" onclick="toggleTrainFavorite('${trainNo}')" style="color: ${starColor}">
                            <i data-lucide="star" style="fill: ${isFav ? '#ffd700' : 'none'};"></i>
                        </button>
                    </h2>
                    <span class="muted-text">Updated: ${data.lastUpdated} | Simulator fallback: ${source.includes('simulation') ? 'YES' : 'NO'}</span>
                </div>
                <div>
                    <span class="badge ${delayClass}">${delayText}</span>
                </div>
            </div>
            <hr class="divider margin-bottom-md">
            <p style="font-weight: 500; font-size: 1rem; color: var(--accent-cyan);">Current status: ${data.currentPosition}</p>
        </div>

        <div class="timeline-card">
            <div class="card-header border-bottom" style="padding: 0 0 20px 0; margin-bottom: 24px;">
                <h3>Vertical Route Timeline</h3>
                <p class="muted-text">Click on any station node to center the Leaflet route map trace.</p>
            </div>
            <div class="timeline">
                ${timelineItems}
            </div>
        </div>
    `;

    document.getElementById('live-result-area').innerHTML = html;
    lucide.createIcons();
}

function startLiveAutoRefresh(trainNo) {
    if (liveIntervalId) clearInterval(liveIntervalId);
    
    const refreshContainer = document.getElementById('live-refresh-container');
    const secondsLabel = document.getElementById('live-refresh-seconds');
    const circle = refreshContainer.querySelector('.progress-ring__circle');
    
    refreshContainer.classList.remove('hidden');
    refreshTimeLeft = 60;
    
    const setCircleOffset = (pct) => {
        const offset = refreshRingTotal - (pct / 100) * refreshRingTotal;
        circle.style.strokeDashoffset = offset;
    };
    
    setCircleOffset(100);
    secondsLabel.innerText = '60s';

    liveIntervalId = setInterval(async () => {
        refreshTimeLeft--;
        secondsLabel.innerText = `${refreshTimeLeft}s`;
        setCircleOffset((refreshTimeLeft / 60) * 100);

        if (refreshTimeLeft <= 0) {
            refreshTimeLeft = 60;
            setCircleOffset(100);
            
            // Trigger API refresh
            try {
                const response = await fetch(`/api/train/live/${trainNo}?simulate=${isSimulateMode}`);
                const res = await response.json();
                if (res.success && res.data) {
                    const oldPosition = document.querySelector('.pnr-header-card p')?.innerText || '';
                    if (oldPosition && oldPosition !== `Current status: ${res.data.currentPosition}`) {
                        sendPushNotification(`Train ${trainNo} Location Update`, res.data.currentPosition);
                    }
                    renderLiveStatus(res.trainNo, res.data, res.source);
                    plotTrainRouteOnMap(res.trainNo, res.data.routeProgress);
                }
            } catch (err) {
                console.error('Live status refresh error:', err);
            }
        }
    }, 1000);
}


// ----------------------------------------------------
// TRAIN FINDER & SEAT/FARE COMPUTATION
// ----------------------------------------------------
async function handleFindTrains() {
    const fromVal = document.getElementById('find-from-input').value.trim();
    const toVal = document.getElementById('find-to-input').value.trim();
    const date = document.getElementById('find-date-input').value;

    const fromCode = fromVal.split('-')[0].trim();
    const toCode = toVal.split('-')[0].trim();

    if (!fromCode || !toCode) {
        alert('Origin and Destination station codes are required.');
        return;
    }

    const resultsArea = document.getElementById('find-results-area');
    resultsArea.innerHTML = `<div class="glass-card"><div class="card-body empty-msg">Finding connecting timetables...<div class="typing-loader"><span></span><span></span><span></span></div></div></div>`;

    try {
        const response = await fetch(`/api/train/between?from=${fromCode}&to=${toCode}&date=${date}`);
        const res = await response.json();

        if (res.success && res.data.length > 0) {
            renderTrainSearchResults(res.data, fromCode, toCode, date);
        } else {
            resultsArea.innerHTML = `<div class="glass-card"><div class="card-body empty-msg">No direct trains found between ${fromCode} and ${toCode} in our database. Try NDLS to BCT for demonstration.</div></div>`;
        }
    } catch (err) {
        resultsArea.innerHTML = `<div class="glass-card"><div class="card-body error empty-msg">Error reaching local Express APIs.</div></div>`;
    }
}

function renderTrainSearchResults(trains, fromCode, toCode, date) {
    const container = document.getElementById('find-results-area');
    container.innerHTML = '';

    trains.forEach(t => {
        const card = document.createElement('div');
        card.className = 'train-card';
        card.id = `train-card-${t.number}`;
        
        card.innerHTML = `
            <div class="train-card-main">
                <div class="train-ident">
                    <h3>${t.number} - ${t.name}</h3>
                    <span>Classes: ${t.classes.join(', ')} | Runs: ${t.runsOn.join(', ')}</span>
                </div>
                <div class="train-timing-row">
                    <div class="time-node">
                        <h4>${t.departure}</h4>
                        <span>${fromCode}</span>
                    </div>
                    <div class="route-arrow">
                        <span class="muted-text">${t.duration}</span>
                        <div class="arrow-line"></div>
                        <span class="muted-text" style="font-size:0.7rem;">${t.distance} km</span>
                    </div>
                    <div class="time-node">
                        <h4>${t.arrival}</h4>
                        <span>${toCode}</span>
                    </div>
                </div>
                <div class="train-card-actions">
                    <button class="card-action-btn" onclick="checkSeatAvailability('${t.number}', '${fromCode}', '${toCode}', '${date}')">Check Seats</button>
                    <button class="card-action-btn" onclick="checkFares('${t.number}', '${fromCode}', '${toCode}')">Check Fare</button>
                    <button class="card-action-btn" onclick="quickTrackTrain('${t.number}')" title="Track Live Location"><i data-lucide="crosshair" style="width:14px; height:14px;"></i></button>
                </div>
            </div>
            <div class="train-card-expanded hidden" id="expanded-${t.number}"></div>
        `;
        container.appendChild(card);
    });
    lucide.createIcons();
}

function swapSearchStations() {
    const fromInput = document.getElementById('find-from-input');
    const toInput = document.getElementById('find-to-input');
    const temp = fromInput.value;
    fromInput.value = toInput.value;
    toInput.value = temp;
}

async function checkSeatAvailability(trainNo, from, to, date) {
    const expandArea = document.getElementById(`expanded-${trainNo}`);
    expandArea.innerHTML = `<div class="empty-msg">Querying seat logs...<div class="typing-loader"><span></span><span></span><span></span></div></div>`;
    expandArea.classList.remove('hidden');

    try {
        const response = await fetch(`/api/train/seat?trainNo=${trainNo}&from=${from}&to=${to}&date=${date}`);
        const res = await response.json();

        if (res.success) {
            let boxes = '';
            Object.keys(res.data.availability).forEach(cls => {
                const status = res.data.availability[cls];
                const isAvail = status.startsWith('AVAILABLE');
                const cardClass = isAvail ? 'available' : 'waitlist';
                
                boxes += `
                    <div class="seat-box-card ${cardClass}">
                        <h5>Class ${cls}</h5>
                        <span>${status}</span>
                    </div>
                `;
            });

            expandArea.innerHTML = `
                <div style="margin-bottom: 12px; display:flex; justify-content:space-between; align-items:center;">
                    <h4 style="font-family:var(--font-outfit); font-size:1rem;">Seat Availability Forecast (${date || 'General'})</h4>
                    <button class="star-btn" onclick="closeExpandedArea('${trainNo}')" style="color:var(--text-muted);"><i data-lucide="x"></i></button>
                </div>
                <div class="seat-grid">
                    ${boxes}
                </div>
            `;
            lucide.createIcons();
        }
    } catch {
        expandArea.innerHTML = `<p class="error empty-msg">Failed to query seat logs.</p>`;
    }
}

async function checkFares(trainNo, from, to) {
    const expandArea = document.getElementById(`expanded-${trainNo}`);
    expandArea.innerHTML = `<div class="empty-msg">Loading ticket fares...<div class="typing-loader"><span></span><span></span><span></span></div></div>`;
    expandArea.classList.remove('hidden');

    try {
        const response = await fetch(`/api/train/fare?trainNo=${trainNo}&from=${from}&to=${to}`);
        const res = await response.json();

        if (res.success) {
            let tableRows = '';
            Object.keys(res.data.fares).forEach(cls => {
                const fare = res.data.fares[cls];
                tableRows += `
                    <tr>
                        <td><strong>${cls}</strong></td>
                        <td>₹${fare.base}</td>
                        <td>₹${fare.reservation}</td>
                        <td>₹${fare.superfast}</td>
                        <td><strong style="color:var(--accent-cyan);">₹${fare.total}</strong></td>
                    </tr>
                `;
            });

            expandArea.innerHTML = `
                <div style="margin-bottom: 12px; display:flex; justify-content:space-between; align-items:center;">
                    <h4 style="font-family:var(--font-outfit); font-size:1rem;">Class Tariff Fare Breakdown (Base + Reservations)</h4>
                    <button class="star-btn" onclick="closeExpandedArea('${trainNo}')" style="color:var(--text-muted);"><i data-lucide="x"></i></button>
                </div>
                <div class="table-responsive">
                    <table class="data-table">
                        <thead>
                            <tr>
                                <th>Class</th>
                                <th>Base Fare</th>
                                <th>Res. Charges</th>
                                <th>Superfast Fee</th>
                                <th>Total Price</th>
                            </tr>
                        </thead>
                        <tbody>
                            ${tableRows}
                        </tbody>
                    </table>
                </div>
            `;
            lucide.createIcons();
        }
    } catch {
        expandArea.innerHTML = `<p class="error empty-msg">Failed to calculate ticket fare.</p>`;
    }
}

function closeExpandedArea(trainNo) {
    document.getElementById(`expanded-${trainNo}`).classList.add('hidden');
}

function quickTrackTrain(trainNo) {
    switchTab('live');
    document.getElementById('live-train-input').value = trainNo;
    handleLiveSearch();
}


// ----------------------------------------------------
// STATION BOARD SEARCH
// ----------------------------------------------------
async function handleBoardSearch() {
    const inputVal = document.getElementById('board-station-input').value.trim();
    const stationCode = inputVal.split('-')[0].trim();

    if (!stationCode) {
        alert('Please enter a valid station name or code.');
        return;
    }

    const tableBody = document.getElementById('board-table-body');
    const resultArea = document.getElementById('board-result-area');
    
    tableBody.innerHTML = `<tr><td colspan="7" class="empty-msg">Querying board listings...<div class="typing-loader"><span></span><span></span><span></span></div></td></tr>`;
    resultArea.classList.remove('hidden');

    try {
        const response = await fetch(`/api/station/board/${stationCode}`);
        const res = await response.json();

        if (res.success && res.data.length > 0) {
            document.getElementById('board-station-title').innerHTML = `Live Arrivals & Departures: <strong>${res.stationName} (${stationCode})</strong>`;
            tableBody.innerHTML = '';
            
            res.data.forEach(t => {
                const tr = document.createElement('tr');
                const delayText = t.delay > 0 ? `<span style="color:var(--error); font-weight:600;">+ ${t.delay}m</span>` : '<span style="color:var(--success); font-weight:600;">On Time</span>';
                
                tr.innerHTML = `
                    <td><strong>${t.trainNo}</strong> - ${t.trainName}</td>
                    <td>${t.origin}</td>
                    <td>${t.destination}</td>
                    <td>${t.arrivalTime || 'Source'}</td>
                    <td>${t.departureTime || 'Destination'}</td>
                    <td><span class="platform-pill">${t.platform}</span></td>
                    <td>${delayText}</td>
                `;
                tableBody.appendChild(tr);
            });
        } else {
            tableBody.innerHTML = `<tr><td colspan="7" class="empty-msg">No active scheduled trains passing through ${stationCode} in the next 4 hours.</td></tr>`;
        }
    } catch {
        tableBody.innerHTML = `<tr><td colspan="7" class="empty-msg error">Failed to retrieve station board records.</td></tr>`;
    }
}


// ----------------------------------------------------
// COACH POSITION DISPLAY
// ----------------------------------------------------
async function handleCoachSearch() {
    const inputVal = document.getElementById('coach-train-input').value.trim();
    const trainNo = inputVal.split('-')[0].trim();

    if (trainNo.length !== 5 || isNaN(trainNo)) {
        alert('Please enter a 5-digit Train Number.');
        return;
    }

    const resultArea = document.getElementById('coach-result-area');
    resultArea.innerHTML = `<div class="glass-card"><div class="card-body empty-msg">Loading platform layouts...<div class="typing-loader"><span></span><span></span><span></span></div></div></div>`;
    resultArea.classList.remove('hidden');

    try {
        const response = await fetch(`/api/train/coach-position/${trainNo}`);
        const res = await response.json();

        if (res.success && res.data) {
            renderCoachPosition(res.data);
        } else {
            resultArea.innerHTML = `<div class="glass-card"><div class="card-body error empty-msg">No coach details available for train ${trainNo}.</div></div>`;
        }
    } catch {
        resultArea.innerHTML = `<div class="glass-card"><div class="card-body error empty-msg">Network error contacting backend.</div></div>`;
    }
}

function renderCoachPosition(data) {
    let coachBlocks = '';
    data.coaches.forEach(coach => {
        let cls = 'general';
        let detail = 'General Seating';
        
        if (coach.startsWith('C')) { cls = 'chair-car'; detail = 'AC Chair Car'; }
        else if (coach.startsWith('E')) { cls = 'ac1'; detail = 'Executive Class'; }
        else if (coach.startsWith('S')) { cls = 'sleeper'; detail = 'Sleeper Class'; }
        else if (coach.startsWith('B') || coach.startsWith('M')) { cls = 'ac3'; detail = 'AC 3 Tier'; }
        else if (coach.startsWith('A')) { cls = 'ac2'; detail = 'AC 2 Tier'; }
        else if (coach.startsWith('H')) { cls = 'ac1'; detail = 'AC First Class'; }
        else if (coach === 'ENG') { cls = 'engine'; detail = 'Locomotive Engine'; }
        else if (coach === 'PC') { cls = 'pantry'; detail = 'Pantry Car'; }
        else if (coach === 'GD') { cls = 'general'; detail = 'Guard Cabin / Luggage'; }

        coachBlocks += `
            <div style="display: inline-flex; flex-direction:column; align-items:center;">
                <div class="coach-block ${cls}" title="${detail}">
                    ${coach}
                </div>
                <span class="coach-block-label">${coach === 'ENG' ? 'FRONT' : coach}</span>
            </div>
        `;
    });

    const html = `
        <div class="glass-card margin-bottom-md">
            <div class="card-body flex-row justify-between align-center">
                <div>
                    <h3 style="font-family:var(--font-outfit); font-size:1.2rem;">${data.trainNo} - ${data.name}</h3>
                    <p class="muted-text">Coach Layout Structure (Engine to Guard Cabin)</p>
                </div>
                <div class="platform-indicator-card">
                    <div>
                        <span class="muted-text" style="text-transform:uppercase; font-size:0.7rem; font-weight:600;">Expected Platform</span>
                        <h4 style="font-family:var(--font-outfit);">Standard Arrival</h4>
                    </div>
                    <div class="platform-num-display">${data.platform}</div>
                </div>
            </div>
        </div>

        <div class="glass-card">
            <div class="card-header border-bottom">
                <h3>Coach Sequence & Identification</h3>
            </div>
            <div class="card-body">
                <div class="coach-map-scroll">
                    <div class="coach-train-spine">
                        ${coachBlocks}
                    </div>
                </div>
                <hr class="divider" style="margin: 20px 0;">
                <div class="flex-row flex-wrap gap-md justify-between">
                    <span class="legend-item"><span class="coach-block engine" style="width:16px; height:12px; display:inline-block; box-shadow:none;"></span> Locomotive</span>
                    <span class="legend-item"><span class="coach-block ac1" style="width:16px; height:12px; display:inline-block; box-shadow:none;"></span> AC Tier 1 / Executive</span>
                    <span class="legend-item"><span class="coach-block ac2" style="width:16px; height:12px; display:inline-block; box-shadow:none;"></span> AC Tier 2</span>
                    <span class="legend-item"><span class="coach-block ac3" style="width:16px; height:12px; display:inline-block; box-shadow:none;"></span> AC Tier 3</span>
                    <span class="legend-item"><span class="coach-block sleeper" style="width:16px; height:12px; display:inline-block; box-shadow:none;"></span> Sleeper Class</span>
                    <span class="legend-item"><span class="coach-block general" style="width:16px; height:12px; display:inline-block; box-shadow:none;"></span> General Seating</span>
                </div>
            </div>
        </div>
    `;

    document.getElementById('coach-result-area').innerHTML = html;
}


// ----------------------------------------------------
// GEOGRAPHICAL ROUTE LEAFLET MAP
// ----------------------------------------------------
function initLeafletMap() {
    if (map) return; // Map already loaded

    // Create map centered on India
    map = L.map('map', {
        zoomControl: true,
        attributionControl: false
    }).setView([20.5937, 78.9629], 5);

    // Dark Theme CartoDB tiles loading
    L.tileLayer('https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png', {
        maxZoom: 18,
        minZoom: 3
    }).addTo(map);

    stationMarkersGroup = L.layerGroup().addTo(map);
}

async function plotTrainRouteOnMap(trainNo, routeProgress) {
    // Ensure map is initialized
    switchTab('map');
    initLeafletMap();

    // Reset previous map items
    if (routeLine) map.removeLayer(routeLine);
    stationMarkersGroup.clearLayers();
    if (trainMarker) map.removeLayer(trainMarker);

    document.getElementById('map-active-train-title').innerHTML = `Map Trace: <strong>Train ${trainNo}</strong>`;
    document.getElementById('map-active-train-desc').innerText = `Tracing coordinates along the route stoppage checkpoints.`;

    // Retrieve station geo coordinates from offline DB
    try {
        const response = await fetch('/api/station/search?q='); // Gets all stations
        const res = await response.json();
        const stationCoordsMap = {};
        
        if (res.success) {
            res.data.forEach(st => {
                stationCoordsMap[st.code] = [st.lat, st.lon];
            });
        }

        const polylineCoords = [];
        let activeCoords = null;
        let activeStationName = '';

        routeProgress.forEach(stop => {
            const coords = stationCoordsMap[stop.stationCode];
            if (coords) {
                polylineCoords.push(coords);

                // Add station marker
                let markerColor = '#64748b'; // default upcoming
                if (stop.status === 'passed') markerColor = '#10b981';
                if (stop.status === 'active') {
                    markerColor = '#00e5ff';
                    activeCoords = coords;
                    activeStationName = stop.stationName;
                }

                const customMarkerHtml = `<div style="background-color:${markerColor}; width:10px; height:10px; border-radius:50%; border:2px solid #fff; box-shadow:0 0 5px rgba(0,0,0,0.5);"></div>`;
                const markerIcon = L.divIcon({
                    className: 'station-map-dot',
                    html: customMarkerHtml,
                    iconSize: [10, 10],
                    iconAnchor: [5, 5]
                });

                const popupContent = `<strong>${stop.stationCode} - ${stop.stationName}</strong><br>Platform: ${stop.platform}<br>Expected arrival: ${stop.expectedArrival || stop.arrivalTime}`;
                L.marker(coords, { icon: markerIcon }).bindPopup(popupContent).addTo(stationMarkersGroup);
            }
        });

        if (polylineCoords.length > 0) {
            // Draw path line connection
            routeLine = L.polyline(polylineCoords, {
                color: '#8a2be2',
                weight: 4,
                opacity: 0.8,
                lineJoin: 'round'
            }).addTo(map);

            // Fit map bounds to show route
            map.fitBounds(routeLine.getBounds(), { padding: [40, 40] });

            // Plot pulsing active train position marker
            if (activeCoords) {
                const trainIconHtml = `<div class="glowing-train-dot" style="background:#00e5ff; width:22px; height:22px; border-radius:50%; border:3px solid #fff; display:flex; align-items:center; justify-content:center; box-shadow:0 0 10px #00e5ff; animation: pulseActive 1.5s infinite;"><i data-lucide="train" style="width:10px; height:10px; color:#060913;"></i></div>`;
                const customTrainIcon = L.divIcon({
                    className: 'train-map-marker',
                    html: trainIconHtml,
                    iconSize: [22, 22],
                    iconAnchor: [11, 11]
                });

                trainMarker = L.marker(activeCoords, { icon: customTrainIcon })
                    .bindPopup(`<strong>Active Train Location</strong><br>Passing: ${activeStationName}`)
                    .addTo(map)
                    .openPopup();
                
                lucide.createIcons();
            }
        }
    } catch (err) {
        console.error('Error plotting route maps:', err);
    }
}

function focusStationOnMap(stationCode) {
    switchTab('map');
    initLeafletMap();

    // Look up coordinates
    fetch(`/api/station/search?q=${stationCode}`)
        .then(r => r.json())
        .then(res => {
            if (res.success && res.data.length > 0) {
                const st = res.data.find(s => s.code === stationCode);
                if (st) {
                    map.setView([st.lat, st.lon], 11);
                }
            }
        });
}


// ----------------------------------------------------
// PERSISTENT FAVORITES CONTROLLER
// ----------------------------------------------------
async function loadFavoritesList() {
    try {
        const response = await fetch('/api/favorites');
        const res = await response.json();
        
        if (res.success) {
            favorites = res.data;
            document.getElementById('stat-favs-count').innerText = favorites.trains.length + favorites.stations.length;
            renderFavoritesTab();
            renderDashboardFavorites();
        }
    } catch (err) {
        console.error('Favorites syncing failed:', err);
    }
}

async function toggleTrainFavorite(number) {
    // Find name details
    const resSearch = await fetch(`/api/train/search?q=${number}`);
    const searchRes = await resSearch.json();
    const trainInfo = searchRes.data.find(t => t.number === number) || { name: 'Express Train', from: 'Source', to: 'Dest' };

    try {
        const response = await fetch('/api/favorites/train', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                number,
                name: trainInfo.name,
                from: trainInfo.from,
                to: trainInfo.to
            })
        });
        const res = await response.json();
        if (res.success) {
            loadFavoritesList();
            
            // Re-render live card button if visible
            const star = document.querySelector('.logo-title button');
            if (star) {
                const isFavNow = res.action === 'added';
                star.style.color = isFavNow ? '#ffd700' : 'rgba(255,255,255,0.2)';
                star.querySelector('i').style.fill = isFavNow ? '#ffd700' : 'none';
            }
        }
    } catch (err) {
        console.error('Failed to update favorites:', err);
    }
}

async function toggleStationFavorite(code, name, state) {
    try {
        const response = await fetch('/api/favorites/station', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ code, name, state })
        });
        const res = await response.json();
        if (res.success) {
            loadFavoritesList();
        }
    } catch (err) {
        console.error('Failed to update favorites:', err);
    }
}

function renderFavoritesTab() {
    const trainsList = document.getElementById('fav-trains-list');
    const stationsList = document.getElementById('fav-stations-list');

    // Render Starred Trains
    if (favorites.trains.length === 0) {
        trainsList.innerHTML = `<li class="empty-msg">No starred trains. Add from the Live Status search.</li>`;
    } else {
        trainsList.innerHTML = '';
        favorites.trains.forEach(t => {
            const li = document.createElement('li');
            li.className = 'fav-item';
            li.innerHTML = `
                <div class="fav-item-details">
                    <h4>${t.number} - ${t.name}</h4>
                    <span>Route: ${t.from} ➔ ${t.to}</span>
                </div>
                <div class="fav-action-row">
                    <button class="glow-btn-secondary" onclick="quickTrackTrain('${t.number}')" style="padding:6px 12px; font-size:0.75rem;">Track</button>
                    <button class="star-btn" onclick="toggleTrainFavorite('${t.number}')"><i data-lucide="trash-2" style="width:16px; color:var(--error);"></i></button>
                </div>
            `;
            trainsList.appendChild(li);
        });
    }

    // Render Starred Stations
    if (favorites.stations.length === 0) {
        stationsList.innerHTML = `<li class="empty-msg">No starred stations. Star from the Directory List below.</li>`;
    } else {
        stationsList.innerHTML = '';
        favorites.stations.forEach(s => {
            const li = document.createElement('li');
            li.className = 'fav-item';
            li.innerHTML = `
                <div class="fav-item-details">
                    <h4>${s.code} - ${s.name}</h4>
                    <span>State: ${s.state}</span>
                </div>
                <div class="fav-action-row">
                    <button class="glow-btn-secondary" onclick="quickCheckBoard('${s.code}')" style="padding:6px 12px; font-size:0.75rem;">Board</button>
                    <button class="star-btn" onclick="toggleStationFavorite('${s.code}')"><i data-lucide="trash-2" style="width:16px; color:var(--error);"></i></button>
                </div>
            `;
            stationsList.appendChild(li);
        });
    }
    lucide.createIcons();
}

function renderDashboardFavorites() {
    const list = document.getElementById('dashboard-favorites-list');
    if (favorites.trains.length === 0 && favorites.stations.length === 0) {
        list.innerHTML = `<p class="empty-msg">No favorites added yet. Star items to view here.</p>`;
        return;
    }

    list.innerHTML = `<div style="display:flex; flex-direction:column; gap:10px;"></div>`;
    const box = list.querySelector('div');

    favorites.trains.forEach(t => {
        const row = document.createElement('div');
        row.className = 'timetable-dir-card';
        row.style.background = 'rgba(138, 43, 226, 0.03)';
        row.innerHTML = `
            <div class="dir-card-info">
                <h4>${t.number} - ${t.name}</h4>
                <span>Route: ${t.from} ➔ ${t.to}</span>
            </div>
            <button class="dir-action-btn" onclick="quickTrackTrain('${t.number}')" title="Track Live Status"><i data-lucide="activity"></i></button>
        `;
        box.appendChild(row);
    });

    favorites.stations.forEach(s => {
        const row = document.createElement('div');
        row.className = 'timetable-dir-card';
        row.style.background = 'rgba(0, 229, 255, 0.03)';
        row.innerHTML = `
            <div class="dir-card-info">
                <h4>${s.code} - ${s.name}</h4>
                <span>State: ${s.state}</span>
            </div>
            <button class="dir-action-btn" onclick="quickCheckBoard('${s.code}')" title="Show Station Board"><i data-lucide="projector"></i></button>
        `;
        box.appendChild(row);
    });

    lucide.createIcons();
}

function quickCheckBoard(stationCode) {
    switchTab('board');
    document.getElementById('board-station-input').value = stationCode;
    handleBoardSearch();
}


// ----------------------------------------------------
// OFFLINE TIMETABLE DIRECTORY & CATALOG
// ----------------------------------------------------
async function loadDashboardTrainDirectory() {
    const listContainer = document.getElementById('dashboard-train-list');
    listContainer.innerHTML = `<div class="empty-msg">Loading local schedules...</div>`;

    try {
        const response = await fetch('/api/train/search?q=');
        const res = await response.json();

        if (res.success && res.data.length > 0) {
            listContainer.innerHTML = '';
            res.data.forEach(t => {
                const card = document.createElement('div');
                card.className = 'timetable-dir-card';
                card.innerHTML = `
                    <div class="dir-card-info">
                        <h4>${t.number}</h4>
                        <span>${t.name}</span>
                    </div>
                    <div class="dir-card-actions">
                        <button class="dir-action-btn" onclick="quickTrackTrain('${t.number}')" title="Track status"><i data-lucide="activity"></i></button>
                        <button class="dir-action-btn" onclick="quickShowSchedule('${t.number}')" title="Show schedule"><i data-lucide="list"></i></button>
                    </div>
                `;
                listContainer.appendChild(card);
            });
            lucide.createIcons();
        }
    } catch {
        listContainer.innerHTML = `<div class="empty-msg error">Failed to load local offline directory.</div>`;
    }
}

async function quickShowSchedule(trainNo) {
    switchTab('live');
    const resultsArea = document.getElementById('live-result-area');
    resultsArea.innerHTML = `<div class="glass-card"><div class="card-body empty-msg">Loading schedule...</div></div>`;
    resultsArea.classList.remove('hidden');

    try {
        const response = await fetch(`/api/train/schedule/${trainNo}`);
        const res = await response.json();

        if (res.success && res.data) {
            const data = res.data;
            let timelineItems = '';
            
            data.schedule.forEach(stop => {
                timelineItems += `
                    <div class="timeline-item upcoming">
                        <div class="timeline-badge"></div>
                        <div class="timeline-content">
                            <div class="timeline-stn-info">
                                <h4>${stop.stationCode} - ${stop.stationName}</h4>
                                <span>Platform No: <span class="platform-pill">${stop.platform || '1'}</span> | Distance: ${stop.distance}km</span>
                            </div>
                            <div class="timeline-time-info">
                                <div class="time-box">
                                    <label>Scheduled Arr</label>
                                    <span>${stop.arrivalTime}</span>
                                </div>
                                <div class="time-box">
                                    <label>Scheduled Dep</label>
                                    <span>${stop.departureTime}</span>
                                </div>
                            </div>
                        </div>
                    </div>
                `;
            });

            resultsArea.innerHTML = `
                <div class="pnr-header-card">
                    <h2 class="logo-title" style="font-size: 1.4rem;">${data.number} - ${data.name}</h2>
                    <span class="muted-text">Route: ${data.from} ➔ ${data.to} | Days: ${data.runsOn.join(', ')}</span>
                </div>
                <div class="timeline-card">
                    <div class="card-header border-bottom" style="padding: 0 0 20px 0; margin-bottom: 24px;">
                        <h3>Scheduled Offline Timetable Stoppages</h3>
                    </div>
                    <div class="timeline">
                        ${timelineItems}
                    </div>
                </div>
            `;
        }
    } catch {
        resultsArea.innerHTML = `<div class="glass-card"><div class="card-body error empty-msg">Failed to query offline schedule.</div></div>`;
    }
}


// ----------------------------------------------------
// AI CONCIERGE & CHAT AGENT
// ----------------------------------------------------
const chatHistory = [];

async function submitChat() {
    const input = document.getElementById('chat-input');
    const msgText = input.value.trim();
    if (!msgText) return;

    input.value = '';
    appendChatMessage('user', msgText);
    
    // Add typing loader bubble
    const loaderId = appendTypingIndicator();

    try {
        const response = await fetch('/api/ai/chat', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                message: msgText,
                history: chatHistory
            })
        });
        const res = await response.json();
        
        // Remove typing indicator
        document.getElementById(loaderId)?.remove();

        if (res.success) {
            appendChatMessage('ai', res.reply);
            chatHistory.push({ sender: 'user', text: msgText });
            chatHistory.push({ sender: 'ai', text: res.reply });
            
            // Check for voice navigation command triggers
            checkForVoiceCommandTriggers(msgText);
        } else {
            appendChatMessage('ai', 'My connection to the local database encountered an issue. How can I help you otherwise?');
        }
    } catch (err) {
        document.getElementById(loaderId)?.remove();
        appendChatMessage('ai', 'Error connecting to the Express API backend.');
    }
}

function appendChatMessage(sender, text) {
    const chatBox = document.getElementById('chat-messages-container');
    const msgDiv = document.createElement('div');
    msgDiv.className = `message ${sender}`;

    // Basic markdown conversion in JS for tables and bold
    let formattedText = text
        .replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>')
        .replace(/\*(.*?)\*/g, '<em>$1</em>')
        .replace(/\n/g, '<br>');

    // Format markdown tables
    if (formattedText.includes('|')) {
        const lines = text.split('\n');
        let tableHtml = '<div class="table-responsive"><table>';
        let inTable = false;
        let lineCount = 0;

        lines.forEach(line => {
            if (line.trim().startsWith('|')) {
                if (!inTable) {
                    inTable = true;
                    tableHtml += '<thead>';
                }
                const cells = line.split('|').map(c => c.trim()).filter(c => c);
                
                // Skip separator rows e.g. |---|---|
                if (line.includes('---')) return;

                tableHtml += '<tr>';
                cells.forEach(cell => {
                    const tag = lineCount === 0 ? 'th' : 'td';
                    tableHtml += `<${tag}>${cell}</${tag}>`;
                });
                tableHtml += '</tr>';

                if (lineCount === 0) {
                    tableHtml += '</thead><tbody>';
                }
                lineCount++;
            } else {
                if (inTable) {
                    inTable = false;
                    tableHtml += '</tbody></table></div>';
                    formattedText += tableHtml;
                }
            }
        });
        if (inTable) {
            tableHtml += '</tbody></table></div>';
            // Replace the table lines section in text with generated table
            const tableLines = lines.filter(l => l.trim().startsWith('|')).join('\n');
            formattedText = formattedText.replace(tableLines.replace(/\n/g, '<br>'), tableHtml);
        }
    }

    msgDiv.innerHTML = `
        <div class="message-bubble">
            <p>${formattedText}</p>
        </div>
    `;
    chatBox.appendChild(msgDiv);
    chatBox.scrollTop = chatBox.scrollHeight;
}

function appendTypingIndicator() {
    const chatBox = document.getElementById('chat-messages-container');
    const id = 'loader-' + Date.now();
    const div = document.createElement('div');
    div.className = 'message ai';
    div.id = id;
    div.innerHTML = `
        <div class="message-bubble">
            <div class="typing-loader">
                <span></span>
                <span></span>
                <span></span>
            </div>
        </div>
    `;
    chatBox.appendChild(div);
    chatBox.scrollTop = chatBox.scrollHeight;
    return id;
}

function sendAiTemplate(promptText) {
    document.getElementById('chat-input').value = promptText;
    submitChat();
}

function toggleVoiceRecognition() {
    if (!recognition) return;
    try {
        recognition.start();
    } catch {
        recognition.stop();
    }
}

// Voice Command parser
function checkForVoiceCommandTriggers(query) {
    const text = query.toLowerCase();
    
    // Status query e.g. "status of 12001"
    const statusMatch = text.match(/status of (\d{5})|track (\d{5})/);
    if (statusMatch) {
        const number = statusMatch[1] || statusMatch[2];
        setTimeout(() => {
            quickTrackTrain(number);
        }, 1500);
    }
}


// ----------------------------------------------------
// SYSTEM CONFIGS & SETTINGS persistence
// ----------------------------------------------------
function loadSettings() {
    isSimulateMode = localStorage.getItem('isSimulateMode') === 'true'; // default false (online mode)
    geminiApiKey = localStorage.getItem('geminiApiKey') || '';
    
    // Update offline network indicator styling
    const statusBox = document.getElementById('network-status');
    const statusLabel = document.getElementById('status-label');
    
    if (isSimulateMode) {
        statusBox.classList.add('offline');
        statusBox.classList.remove('online');
        statusLabel.innerText = 'Offline Mode';
    } else {
        statusBox.classList.add('online');
        statusBox.classList.remove('offline');
        statusLabel.innerText = 'Online Mode';
    }

    // Call server to load favorites
    loadFavoritesList();
}

function saveSettings() {
    isSimulateMode = document.getElementById('settings-offline-toggle').checked;
    geminiApiKey = document.getElementById('settings-gemini-key').value.trim();

    localStorage.setItem('isSimulateMode', isSimulateMode);
    localStorage.setItem('geminiApiKey', geminiApiKey);

    // Save key in env via session or simply apply client-side
    // Let's pass the API key on each AI request if required, or store it in localStorage
    
    // Refresh indicator
    loadSettings();
    document.getElementById('settings-modal').classList.remove('active');
}


// ----------------------------------------------------
// HTML5 BROWSER WEB PUSH NOTIFICATIONS
// ----------------------------------------------------
function requestNotificationPermission() {
    if (!('Notification' in window)) {
        alert('This browser does not support desktop notifications.');
        return;
    }
    
    Notification.requestPermission().then(permission => {
        const btn = document.getElementById('notification-toggle-btn');
        if (permission === 'granted') {
            btn.style.color = 'var(--accent-cyan)';
            btn.style.borderColor = 'var(--accent-cyan)';
            btn.title = 'Notifications Enabled';
            sendPushNotification('Quantum Rail Enabled', 'You will now receive desktop alerts for delays and PNR tracking changes.');
        } else {
            btn.style.color = 'var(--text-secondary)';
            btn.style.borderColor = 'var(--border-glass)';
        }
    });
}

function sendPushNotification(title, body) {
    if (Notification.permission === 'granted') {
        new Notification(title, {
            body: body,
            icon: 'favicon.ico' // Or train logo
        });
    }
}

function sendTestNotification() {
    if (Notification.permission !== 'granted') {
        Notification.requestPermission().then(permission => {
            if (permission === 'granted') {
                sendPushNotification('Test Alert Successful! 🔔', 'Quantum Rail notifications are successfully set up.');
            } else {
                alert('Notifications blocked. Please enable them in your browser settings.');
            }
        });
    } else {
        sendPushNotification('Test Alert Successful! 🔔', 'Quantum Rail notifications are successfully set up.');
    }
}
