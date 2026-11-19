---
layout: dashboard
title: GoM Rig Tracker
permalink: /gom-rig-tracker/
---

<p class="font-merriweather" style="font-size:0.97rem; line-height:1.85; margin-bottom:1.75rem;">
An interactive look at new-well drilling activity in the U.S. Gulf of Mexico, built on BSEE's
<a href="https://www.data.bsee.gov/Well/EWellAPD/Default.aspx" target="_blank">eWell APD</a>,
<a href="https://www.data.bsee.gov/Well/Files/eWellWARRawData.zip" target="_blank">Well Activity Report (WAR)</a> and
<a href="https://www.data.bsee.gov/Well/Files/eWellEORRawData.zip" target="_blank">End of Operations Report (EOR)</a> data.
Scope is limited to genuinely new wellbores (not sidetracks or bypasses), timed by each well's
<em>factual, reported</em> spud date rather than its permit-approval date, and refreshed monthly.
See <a href="{{ site.baseurl }}/data_analytics/2026/08/29/build-gom-rig-tracker.html">Build a Gulf of Mexico Rig Tracker Using BSEE APD Data and Plotly</a> for the
underlying workflow.
</p>

<!-- Shared controls row: timeframe + MPD filter -->
<div style="display:flex; flex-wrap:wrap; align-items:center; gap:1.25rem; margin-bottom:1.5rem;">

  <div id="gom-timeframe-controls" role="group" aria-label="Timeframe" style="display:flex; flex-wrap:wrap; gap:0.5rem;">
    <button type="button" data-months="1" onclick="gomSetTimeframe(1)" aria-pressed="false"
            class="font-poppins font-normal filter-pill"
            style="font-size:0.78rem; padding:0.45rem 0.9rem; border-radius:999px; border:1px solid transparent; cursor:pointer;">
      Last Month
    </button>
    <button type="button" data-months="3" onclick="gomSetTimeframe(3)" aria-pressed="false"
            class="font-poppins font-normal filter-pill"
            style="font-size:0.78rem; padding:0.45rem 0.9rem; border-radius:999px; border:1px solid transparent; cursor:pointer;">
      Last 3 Months
    </button>
    <button type="button" data-months="6" onclick="gomSetTimeframe(6)" aria-pressed="true"
            class="font-poppins font-normal filter-pill active"
            style="font-size:0.78rem; padding:0.45rem 0.9rem; border-radius:999px; border:1px solid transparent; cursor:pointer;">
      Last 6 Months
    </button>
  </div>

  <div style="width:1px; height:1.5rem; background:rgba(164,163,168,0.3);" aria-hidden="true"></div>

  <div id="gom-mpd-controls" role="group" aria-label="MPD filter" style="display:flex; gap:0.5rem;">
    <button type="button" data-enabled="true" onclick="gomSetMpdOnly(!gomState.mpdOnly)" aria-pressed="false"
            class="font-poppins font-normal filter-pill"
            style="font-size:0.78rem; padding:0.45rem 0.9rem; border-radius:999px; border:1px solid transparent; cursor:pointer;">
      MPD Wells Only
    </button>
  </div>

</div>
<p class="font-merriweather text-meta" style="font-size:0.8rem; margin:-0.75rem 0 1.5rem;">
  "MPD Wells Only" flags wells whose BSEE Well Activity Report remarks mention managed-pressure-drilling
  equipment or technique (MPD, RCD, sealing element, bearing, SBP/surface back pressure, or "choke" alongside
  one of those) — a keyword match on real field remarks, not a certified record.
</p>

<!-- Map + bar chart, side by side above ~900px -->
<style>
  @media (max-width: 900px) {
    #gom-charts-grid { grid-template-columns: 1fr !important; }
  }
</style>
<div id="gom-charts-grid" style="display:grid; grid-template-columns:1.4fr 1fr; gap:1.5rem; align-items:start;">

  <div>
    <div id="gom-colormode-controls" role="group" aria-label="Color map by" style="display:flex; flex-wrap:wrap; gap:0.5rem; margin-bottom:0.75rem;">
      <button type="button" data-mode="water_depth" onclick="gomSetColorMode('water_depth')" aria-pressed="true"
              class="font-poppins font-normal filter-pill active"
              style="font-size:0.75rem; padding:0.35rem 0.75rem; border-radius:999px; border:1px solid transparent; cursor:pointer;">
        Water Depth
      </button>
      <button type="button" data-mode="operator" onclick="gomSetColorMode('operator')" aria-pressed="false"
              class="font-poppins font-normal filter-pill"
              style="font-size:0.75rem; padding:0.35rem 0.75rem; border-radius:999px; border:1px solid transparent; cursor:pointer;">
        Operator
      </button>
      <button type="button" data-mode="rig_type" onclick="gomSetColorMode('rig_type')" aria-pressed="false"
              class="font-poppins font-normal filter-pill"
              style="font-size:0.75rem; padding:0.35rem 0.75rem; border-radius:999px; border:1px solid transparent; cursor:pointer;">
        Rig Type
      </button>
    </div>

    <div id="gom-map-container" style="width:100%; height:60vh; min-height:460px; border:1px solid rgba(164,163,168,0.3); border-radius:8px; overflow:hidden; position:relative;">
      <div id="gom-map" style="width:100%; height:100%;">
        <p style="text-align:center; padding:2rem; color:#999;">Loading map&hellip;</p>
      </div>
    </div>
    <div id="gom-map-legend" style="display:flex; flex-wrap:wrap; gap:0.9rem; margin-top:0.75rem;"></div>
    <small class="fig-caption">New wells only, selected timeframe. Hover a point for well details; zoom and selection tools in the upper-left.</small>
  </div>

  <div>
    <div id="gom-groupby-controls" role="group" aria-label="Group bar chart by" style="display:flex; gap:0.5rem; margin-bottom:0.75rem;">
      <button type="button" data-mode="operator" onclick="gomSetGroupBy('operator')" aria-pressed="true"
              class="font-poppins font-normal filter-pill active"
              style="font-size:0.75rem; padding:0.35rem 0.75rem; border-radius:999px; border:1px solid transparent; cursor:pointer;">
        By Operator
      </button>
      <button type="button" data-mode="rig" onclick="gomSetGroupBy('rig')" aria-pressed="false"
              class="font-poppins font-normal filter-pill"
              style="font-size:0.75rem; padding:0.35rem 0.75rem; border-radius:999px; border:1px solid transparent; cursor:pointer;">
        By Rig
      </button>
    </div>

    <div id="gom-bar-chart" style="width:100%; min-height:320px;">
      <p style="text-align:center; padding:2rem; color:#999;">Loading chart&hellip;</p>
    </div>
    <small class="fig-caption">Click a bar to see its recent wells timeline below.</small>
  </div>
</div>

<!-- Drill-down timeline, hidden until a bar is clicked -->
<div id="gom-timeline-section" style="display:none; margin-top:2.5rem; padding-top:1.5rem; border-top:1px solid rgba(164,163,168,0.3);">
  <div style="display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:0.75rem; margin-bottom:0.75rem;">
    <h3 id="gom-timeline-heading" class="font-poppins font-semibold text-almost-black" style="font-size:1.1rem; margin:0;">
      Recent New Wells
    </h3>
    <button type="button" onclick="gomClearSelection()"
            class="font-poppins font-normal link-accent"
            style="font-size:0.8rem; background:none; border:none; cursor:pointer; padding:0.25rem 0;">
      Clear selection
    </button>
  </div>
  <div id="gom-timeline-chart" style="width:100%; min-height:320px;"></div>
  <small class="fig-caption">Each point is one new well for the selected operator/rig, within the current timeframe.</small>
</div>

<script src="https://cdn.plot.ly/plotly-2.35.2.min.js"></script>
<script>window.SITE_BASEURL = "{{ site.baseurl }}";</script>
<script src="{{ site.baseurl }}/assets/js/gomRigTrackerDashboard.js"></script>
