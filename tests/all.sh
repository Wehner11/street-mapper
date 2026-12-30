#!/bin/bash
# Every test that needs no browser, three at a time.   bash tests/all.sh [folder for the logs]
cd "$(dirname "$0")/.." || exit 1; export O=${1:-$(mktemp -d)}; mkdir -p "$O"; rm -f "$O"/*.log
one(){ local t=$1; shift; timeout 900 node tests/$t.js "$@" > "$O/$t.log" 2>&1; local e=$?; echo "exit $e" >> "$O/$t.log"; [ $e = 0 ] && echo "ok      $t" || echo "FAILED  $t   ($O/$t.log)"; }; export -f one
printf '%s\n' restart drawing_memory "many_drives 3" things standing map_edges road_surface oncoming height twice saving way signmatch nostop reaim signwords aim_start fields ground marks feet steady walls "plane 5" nav carpet lens slip strokes again ix_basic ix_edge_cases ix_traffic_day_night samesign burst midroad clearroad | xargs -P 3 -I{} bash -c 'one {}' | tee "$O/all.txt"
! grep -q FAILED "$O/all.txt"
