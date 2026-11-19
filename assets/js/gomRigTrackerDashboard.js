// GoM Rig Tracker dashboard: map + bar chart + drill-down timeline.
// Vanilla JS, no bundler -- same pattern as updateBSEEMap.js (fetch once,
// re-render on control changes via Plotly.newPlot/react).

// Same custom light-blue -> navy scale as updateBSEEMap.js, reused verbatim
// so the two pages match.
const GOM_WATER_DEPTH_COLORSCALE = [
  [0.0, 'rgb(240, 248, 255)'],
  [0.2, 'rgb(173, 216, 230)'],
  [0.4, 'rgb(135, 206, 235)'],
  [0.6, 'rgb(70, 130, 180)'],
  [0.8, 'rgb(25, 25, 112)'],
  [1.0, 'rgb(0, 0, 139)']
];

// Same 17-colour qualitative operator palette as the notebook's operator map.
const GOM_OPERATOR_PALETTE = [
  '#8DC63F', '#8C8C8C', '#7D8471', '#00914A', '#9B8281', '#6E7B8B', '#0060AA',
  '#0093D0', '#002F6C', '#B0A695', '#E4002B', '#DD1D21', '#00A99D', '#00615A',
  '#F7941D', '#5C6670', '#A9A18C'
];

// Same Tableau-colorblind subset as the notebook's rig-type map.
const GOM_RIG_TYPE_COLORS = {
  'DP SEMISUBMERSIBLE': '#006BA4',
  'DRILLSHIP': '#FF800E',
  'JACKUP': '#ABABAB',
  'PLATFORM': '#595959'
};
const GOM_RIG_TYPE_FALLBACK = '#999999';

const gomState = {
  timeframeMonths: 6,
  colorMode: 'water_depth',
  groupBy: 'operator',
  selectedEntity: null,
  mpdOnly: false
};

let gomRawData = [];
let gomOperatorColorMap = {};
let gomRigTypeByRig = {};

function gomFormatNumber(number) {
  return new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 }).format(number);
}

function gomFormatDate(iso) {
  if (!iso) return null;
  const d = new Date(iso);
  if (isNaN(d)) return null;
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

function gomOperatorName(row) {
  return row.BUS_ASC_NAME || 'Unknown Operator';
}

function gomRigName(row) {
  return row.RIG_NAME || 'Unknown Rig';
}

// Stable across timeframe/MPD toggles: built once from the full New-Wells
// set, not the currently-filtered rows, so an operator's colour and a
// rig's type-derived colour never shift as the user narrows the view.
function gomBuildStableLookups(newWellsRows) {
  const operatorNames = Array.from(new Set(newWellsRows.map(gomOperatorName))).sort();
  gomOperatorColorMap = {};
  operatorNames.forEach((name, i) => {
    gomOperatorColorMap[name] = GOM_OPERATOR_PALETTE[i % GOM_OPERATOR_PALETTE.length];
  });

  gomRigTypeByRig = {};
  newWellsRows.forEach(row => {
    const rig = gomRigName(row);
    if (!(rig in gomRigTypeByRig)) gomRigTypeByRig[rig] = row.RIG_TYPE_CODE;
  });
}

function gomOperatorColor(name) {
  return gomOperatorColorMap[name] || GOM_OPERATOR_PALETTE[0];
}

function gomRigTypeColor(code) {
  return GOM_RIG_TYPE_COLORS[code] || GOM_RIG_TYPE_FALLBACK;
}

function gomRigColorByRigName(rig) {
  return gomRigTypeColor(gomRigTypeByRig[rig]);
}

function gomEntityColor(groupBy, entityName) {
  return groupBy === 'operator' ? gomOperatorColor(entityName) : gomRigColorByRigName(entityName);
}

// --- Data pipeline -------------------------------------------------------

function gomGetNewWells(data) {
  return data.filter(row =>
    row.SURF_LATITUDE != null && row.SURF_LONGITUDE != null &&
    row.SURF_LATITUDE >= 20 && row.SURF_LATITUDE <= 35 &&
    row.SURF_LONGITUDE >= -100 && row.SURF_LONGITUDE <= -80 &&
    row.WATER_DEPTH != null &&
    row.ACTUAL_SPUD_DATE != null &&
    (row.PERMIT_TYPE === 'New Well' || row.PERMIT_TYPE === 'Revised New Well')
  );
}

function gomApplyTimeframe(rows, months) {
  const cutoff = new Date();
  cutoff.setMonth(cutoff.getMonth() - months);
  return rows.filter(row => {
    const spud = new Date(row.ACTUAL_SPUD_DATE);
    if (isNaN(spud) || spud < cutoff) return false;
    if (row.ACTUAL_END_DATE) {
      const end = new Date(row.ACTUAL_END_DATE);
      if (!isNaN(end) && end < cutoff) return false;
    }
    return true;
  });
}

function gomApplyMpdFilter(rows) {
  if (!gomState.mpdOnly) return rows;
  return rows.filter(row => row.MPD_MENTIONED === true);
}

function gomCurrentRows() {
  const newWells = gomGetNewWells(gomRawData);
  const timeframed = gomApplyTimeframe(newWells, gomState.timeframeMonths);
  return gomApplyMpdFilter(timeframed);
}

// --- Hover text ------------------------------------------------------------

function gomMpdLine(row) {
  return row.MPD_MENTIONED
    ? `MPD: Yes (${row.MPD_KEYWORDS_MATCHED || 'match found'})`
    : 'MPD: No mention found';
}

function gomHoverText(row) {
  const spud = gomFormatDate(row.ACTUAL_SPUD_DATE) || 'N/A';
  const end = gomFormatDate(row.ACTUAL_END_DATE);
  const approved = gomFormatDate(row.APD_STATUS_DT) || 'N/A';
  let lines = [
    `Well: ${row.WELL_NAME || 'N/A'}`,
    `API: ${row.API_WELL_NUMBER || 'N/A'}`,
    `Operator: ${gomOperatorName(row)}`,
    `Rig: ${gomRigName(row)}`,
    `Rig Type: ${row.RIG_TYPE_CODE || 'N/A'}`,
    `Water Depth: ${gomFormatNumber(row.WATER_DEPTH)} ft`,
    `Spud: ${spud}`
  ];
  if (end) {
    lines.push(`End${row.BOREHOLE_STAT ? ` (${row.BOREHOLE_STAT})` : ''}: ${end}`);
  }
  lines.push(`Approved: ${approved}`);
  lines.push(gomMpdLine(row));
  return lines.join('<br>');
}

// --- Empty-state helper (never leave a chart div as a blank ground) -------

function gomEnsurePlotTarget(id, emptyMessage, rows) {
  const el = document.getElementById(id);
  if (!el) return null;
  if (rows.length === 0) {
    el.innerHTML = `<p style="text-align:center; padding:60px 20px; color:#999; font-size:0.9rem;">${emptyMessage}</p>`;
    return null;
  }
  // Clear any previous empty-state message so Plotly gets a clean target.
  if (el.querySelector('p')) el.innerHTML = '';
  return el;
}

// --- Map --------------------------------------------------------------------

function gomRenderMapLegend(entries) {
  const el = document.getElementById('gom-map-legend');
  if (!el) return;
  if (!entries.length) { el.innerHTML = ''; el.style.display = 'none'; return; }
  el.style.display = 'flex';
  el.innerHTML = entries.map(({ label, color }) => `
    <span style="display:inline-flex; align-items:center; gap:0.4rem; font-size:0.78rem;">
      <span style="width:10px; height:10px; border-radius:50%; background:${color}; display:inline-block; flex-shrink:0;"></span>
      ${label}
    </span>
  `).join('');
}

function gomRenderMap(rows) {
  const mapDiv = gomEnsurePlotTarget('gom-map', 'No wells match the current filters.', rows);
  if (!mapDiv) { gomRenderMapLegend([]); return; }

  const marker = { size: 9, opacity: 0.85 };
  let legendEntries = [];

  if (gomState.colorMode === 'water_depth') {
    marker.color = rows.map(r => r.WATER_DEPTH);
    marker.colorscale = GOM_WATER_DEPTH_COLORSCALE;
    marker.colorbar = { title: { text: 'Water Depth (ft)' }, tickformat: ',.0f' };
    marker.showscale = true;
  } else if (gomState.colorMode === 'operator') {
    marker.color = rows.map(r => gomOperatorColor(gomOperatorName(r)));
    marker.showscale = false;
    const names = Array.from(new Set(rows.map(gomOperatorName))).sort();
    legendEntries = names.map(name => ({ label: name, color: gomOperatorColor(name) }));
  } else {
    marker.color = rows.map(r => gomRigTypeColor(r.RIG_TYPE_CODE));
    marker.showscale = false;
    const codes = Array.from(new Set(rows.map(r => r.RIG_TYPE_CODE || 'Unknown'))).sort();
    legendEntries = codes.map(code => ({ label: code, color: gomRigTypeColor(code) }));
  }

  const trace = {
    type: 'scattermapbox',
    lat: rows.map(r => r.SURF_LATITUDE),
    lon: rows.map(r => r.SURF_LONGITUDE),
    mode: 'markers',
    marker,
    text: rows.map(gomHoverText),
    hovertemplate: '%{text}<extra></extra>'
  };

  const layout = {
    mapbox: { style: 'open-street-map', center: { lat: 27.5, lon: -90 }, zoom: 4.5 },
    margin: { t: 10, r: 10, b: 10, l: 10 }
  };

  Plotly.newPlot('gom-map', [trace], layout, { responsive: true }).then(() => {
    Plotly.Plots.resize(mapDiv);
  });
  gomRenderMapLegend(legendEntries);
}

// --- Bar chart ---------------------------------------------------------------

function gomRenderBarChart(rows) {
  const barDiv = gomEnsurePlotTarget('gom-bar-chart', 'No wells match the current filters.', rows);
  if (!barDiv) return;

  const keyFn = gomState.groupBy === 'operator' ? gomOperatorName : gomRigName;
  const counts = {};
  rows.forEach(row => {
    const key = keyFn(row);
    counts[key] = (counts[key] || 0) + 1;
  });

  const entries = Object.entries(counts).sort((a, b) => a[1] - b[1]); // ascending so the bar chart reads top-to-bottom descending
  const labels = entries.map(e => e[0]);
  const values = entries.map(e => e[1]);
  const colors = labels.map(label => gomEntityColor(gomState.groupBy, label));

  const trace = {
    type: 'bar',
    orientation: 'h',
    x: values,
    y: labels,
    marker: { color: colors },
    hovertemplate: '%{y}: %{x} new well(s)<extra></extra>'
  };

  const layout = {
    margin: { t: 10, r: 20, b: 40, l: 190 },
    xaxis: { title: { text: 'New Wells' }, dtick: 1 },
    height: Math.max(320, labels.length * 26)
  };

  Plotly.newPlot('gom-bar-chart', [trace], layout, { responsive: true }).then(() => {
    Plotly.Plots.resize(barDiv);
  });

  barDiv.removeAllListeners && barDiv.removeAllListeners('plotly_click');
  barDiv.on('plotly_click', data => {
    const point = data.points && data.points[0];
    if (point) gomOnEntitySelected(point.y);
  });
}

// --- Timeline ------------------------------------------------------------

function gomRenderTimeline(rows) {
  const section = document.getElementById('gom-timeline-section');
  if (!gomState.selectedEntity) {
    if (section) section.style.display = 'none';
    return;
  }

  const keyFn = gomState.groupBy === 'operator' ? gomOperatorName : gomRigName;
  const entityRows = rows.filter(row => keyFn(row) === gomState.selectedEntity);

  if (!entityRows.length) {
    // The entity dropped out of the current timeframe/MPD filter -- clear
    // the selection instead of showing a stale or empty chart.
    gomState.selectedEntity = null;
    if (section) section.style.display = 'none';
    return;
  }

  if (section) section.style.display = '';
  const heading = document.getElementById('gom-timeline-heading');
  if (heading) heading.textContent = `Recent New Wells — ${gomState.selectedEntity}`;

  const timelineDiv = gomEnsurePlotTarget('gom-timeline-chart', 'No wells to display.', entityRows);
  if (!timelineDiv) return;

  const color = gomEntityColor(gomState.groupBy, gomState.selectedEntity);
  const trace = {
    type: 'scatter',
    mode: 'markers',
    x: entityRows.map(r => r.ACTUAL_SPUD_DATE),
    y: entityRows.map(r => r.WATER_DEPTH),
    marker: { color, size: 11, opacity: 0.85 },
    text: entityRows.map(gomHoverText),
    hovertemplate: '%{text}<extra></extra>'
  };

  const layout = {
    margin: { t: 10, r: 20, b: 50, l: 70 },
    xaxis: { title: { text: 'Spud Date' }, type: 'date' },
    yaxis: { title: { text: 'Water Depth (ft)' } }
  };

  Plotly.newPlot('gom-timeline-chart', [trace], layout, { responsive: true }).then(() => {
    Plotly.Plots.resize(timelineDiv);
  });
}

function gomOnEntitySelected(entityName) {
  gomState.selectedEntity = entityName;
  gomRenderTimeline(gomCurrentRows());
}

function gomClearSelection() {
  gomState.selectedEntity = null;
  gomRenderTimeline(gomCurrentRows());
}

// --- Controls ------------------------------------------------------------

function gomSetActivePill(containerId, predicate) {
  const container = document.getElementById(containerId);
  if (!container) return;
  container.querySelectorAll('.filter-pill').forEach(btn => {
    const isActive = predicate(btn);
    btn.classList.toggle('active', isActive);
    btn.setAttribute('aria-pressed', String(isActive));
  });
}

function gomSetTimeframe(months) {
  gomState.timeframeMonths = months;
  gomSetActivePill('gom-timeframe-controls', btn => Number(btn.dataset.months) === months);
  gomRerenderAll();
}

function gomSetColorMode(mode) {
  gomState.colorMode = mode;
  gomSetActivePill('gom-colormode-controls', btn => btn.dataset.mode === mode);
  gomRenderMap(gomCurrentRows());
}

function gomSetGroupBy(mode) {
  gomState.groupBy = mode;
  gomState.selectedEntity = null;
  gomSetActivePill('gom-groupby-controls', btn => btn.dataset.mode === mode);
  const rows = gomCurrentRows();
  gomRenderBarChart(rows);
  gomRenderTimeline(rows);
}

function gomSetMpdOnly(enabled) {
  gomState.mpdOnly = enabled;
  gomSetActivePill('gom-mpd-controls', btn => (btn.dataset.enabled === 'true') === enabled);
  gomRerenderAll();
}

function gomRerenderAll() {
  const rows = gomCurrentRows();
  gomRenderMap(rows);
  gomRenderBarChart(rows);
  gomRenderTimeline(rows);
}

// --- Bootstrap -------------------------------------------------------------

async function gomLoadDashboard() {
  const mapDiv = document.getElementById('gom-map');
  if (!mapDiv) return; // not on the dashboard page

  try {
    const response = await fetch((window.SITE_BASEURL || '') + '/data/processed/gom_2025_wells.json');
    if (!response.ok) throw new Error(`Failed to load data (HTTP ${response.status})`);
    gomRawData = await response.json();

    gomBuildStableLookups(gomGetNewWells(gomRawData));
    gomRerenderAll();

    window.addEventListener('resize', () => {
      ['gom-map', 'gom-bar-chart', 'gom-timeline-chart'].forEach(id => {
        const el = document.getElementById(id);
        if (el && el.data) Plotly.Plots.resize(el);
      });
    });
  } catch (error) {
    console.error('GoM Rig Tracker dashboard error:', error);
    const container = document.getElementById('gom-map-container');
    if (container) {
      container.innerHTML = `<p style="color:red; text-align:center; padding:100px;">Error: ${error.message}</p>`;
    }
  }
}

document.addEventListener('DOMContentLoaded', gomLoadDashboard);
