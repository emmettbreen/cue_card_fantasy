#!/usr/bin/env bash
# Plays a whole long-term matchup against schema.sql on a local Postgres.
# Usage: tests/db-flow.sh "psql connection args"   (expects tests/supabase-stub.sql, schema.sql and seed.sql loaded)
set -u
PSQL="psql $1 -X -q -t -A -v ON_ERROR_STOP=1"
fail=0
as() { $PSQL -c "set role authenticated; set request.jwt.sub = '$1'; $2" 2>&1; }
ok() { local out; out=$(as "$1" "$2"); if [ $? -ne 0 ]; then echo "FAIL (expected success): $2 -> $out"; fail=1; fi; echo "$out" | tail -1; }
bad() { local out; out=$(as "$1" "$2"); if [ $? -eq 0 ]; then echo "FAIL (expected error '$3'): $2"; fail=1; elif ! grep -q "$3" <<<"$out"; then echo "FAIL (wrong error, wanted '$3'): $out"; fail=1; fi; }
eq() { if [ "$1" != "$2" ]; then echo "FAIL: $3: got '$1', want '$2'"; fail=1; fi; }

$PSQL -c "truncate public.matchups, public.profiles cascade; delete from auth.users;"
A=$($PSQL -c "insert into auth.users (raw_user_meta_data) values ('{\"username\":\"Emmett\"}') returning id" | head -1)
B=$($PSQL -c "insert into auth.users (raw_user_meta_data) values ('{\"username\":\"priya\"}') returning id" | head -1)
C=$($PSQL -c "insert into auth.users (raw_user_meta_data) values ('{\"username\":\"outsider\"}') returning id" | head -1)
eq "$($PSQL -c "select username from profiles where id='$A'")" "emmett" "username lowercased"

bad "$A" "select create_matchup('emmett','long','S52E08',4)" "other than yourself"
bad "$A" "select create_matchup('priya','long','S52E07',4)" "already started"
bad "$A" "select create_matchup('priya','long','S52E08',1)" "at least 2"
M=$(ok "$A" "select create_matchup('priya','long','S52E08',4)")
bad "$A" "select respond_invite('$M', true)" "not yours"
bad "$C" "select make_pick('$M', 'Jules Okafor')" "Not your matchup"
eq "$(as "$C" "select count(*) from matchups")" "0" "outsider sees no matchups"
ok "$B" "select respond_invite('$M', true)" >/dev/null
FIRST=$($PSQL -c "select first_pick from matchups where id='$M'")
SECOND=$([ "$FIRST" = "$A" ] && echo "$B" || echo "$A")
bad "$SECOND" "select make_pick('$M', 'Jules Okafor')" "not your pick"
bad "$FIRST" "select make_pick('$M', 'Dana Whitlow')" "not a cast member"
# snake: F S S F F S S F F S S F
ORDER=("$FIRST" "$SECOND" "$SECOND" "$FIRST" "$FIRST" "$SECOND" "$SECOND" "$FIRST" "$FIRST" "$SECOND" "$SECOND" "$FIRST")
CASTS=("Jules Okafor" "Ozzie Kwan" "Pearl Achebe" "Benny Lindqvist" "Dina Szabo" "Nora Bellweather" "Celeste Ward" "Gus Hollander" "Tamsin Rhee" "Rafael Dunmore" "Lonnie Price" "Marisol Reyes-Tate")
for i in "${!ORDER[@]}"; do
  [ $i -eq 2 ] && bad "${ORDER[$i]}" "select make_pick('$M', 'Jules Okafor')" "already drafted"
  ok "${ORDER[$i]}" "select make_pick('$M', '${CASTS[$i]}')" >/dev/null
done
eq "$($PSQL -c "select status from matchups where id='$M'")" "active" "draft completes"
eq "$($PSQL -c "select count(*) from lineups where matchup_id='$M'")" "2" "starting lineups created"
eq "$($PSQL -c "select cold_open||','||commercial||','||live_sketch||','||weekend_update from lineups where matchup_id='$M' and user_id='$FIRST'")" "Jules Okafor,Benny Lindqvist,Dina Szabo,Gus Hollander" "first player's default lineup is their picks in order"
bad "$FIRST" "select make_pick('$M', 'Mo Farrokh')" "not open"

ROSTER=($($PSQL -c "select replace(cast_name,' ','_') from rosters where matchup_id='$M' and user_id='$FIRST' order by added_at" | tr '\n' ' '))
r() { echo "${ROSTER[$1]//_/ }"; }
bad "$FIRST" "select save_lineup('$M','S52E07','$(r 0)','$(r 1)','$(r 2)','$(r 3)')" "not part of this matchup"
bad "$FIRST" "select save_lineup('$M','S52E08','$(r 0)','$(r 0)','$(r 2)','$(r 3)')" "four different"
bad "$FIRST" "select save_lineup('$M','S52E08','Mo Farrokh','$(r 1)','$(r 2)','$(r 3)')" "on your roster"
ok "$FIRST" "select save_lineup('$M','S52E09','$(r 5)','$(r 4)','$(r 3)','$(r 2)')" >/dev/null

# Free agent: drop roster[2] (in the S52E08 lineup and the saved S52E09 lineup), add Mo Farrokh
bad "$FIRST" "select claim_free_agent('$M','$(r 2)','$(r 0)')" "already on a roster"
bad "$FIRST" "select claim_free_agent('$M','Mo Farrokh','Wren Castellano')" "not on your roster"
ok "$FIRST" "select claim_free_agent('$M','Mo Farrokh','$(r 2)')" >/dev/null
eq "$($PSQL -c "select string_agg(episode_id||':'||live_sketch||'/'||weekend_update, ' ' order by episode_id) from lineups where matchup_id='$M' and user_id='$FIRST'")" "S52E08:Mo Farrokh/Gus Hollander S52E09:Gus Hollander/Mo Farrokh" "free agent replaces the dropped player in open lineups"

# Trade: FIRST gives roster[0] for one of SECOND's
THEIRS=$($PSQL -c "select cast_name from rosters where matchup_id='$M' and user_id='$SECOND' order by added_at limit 1")
bad "$FIRST" "select propose_trade('$M', array['$(r 0)'], array[]::text[])" "same number"
bad "$FIRST" "select propose_trade('$M', array['$THEIRS'], array['$(r 0)'])" "not on the rosters"
T=$(ok "$FIRST" "select propose_trade('$M', array['$(r 0)'], array['$THEIRS'])")
T2=$(ok "$SECOND" "select propose_trade('$M', array['$THEIRS'], array['$(r 1)'])")
bad "$FIRST" "select respond_trade('$T', true)" "not yours"
bad "$C" "select respond_trade('$T', true)" "not yours"
ok "$SECOND" "select respond_trade('$T', true)" >/dev/null
eq "$($PSQL -c "select user_id from rosters where matchup_id='$M' and cast_name='$THEIRS'")" "$FIRST" "trade moved their player to me"
eq "$($PSQL -c "select user_id from rosters where matchup_id='$M' and cast_name='$(r 0)'")" "$SECOND" "trade moved my player to them"
eq "$($PSQL -c "select status from trades where id='$T2'")" "canceled" "overlapping offer canceled"
eq "$($PSQL -c "select count(*) from rosters where matchup_id='$M' group by user_id order by 1" | tr '\n' ' ')" "6 6 " "rosters stay at 6"
eq "$($PSQL -c "select count(*) from lineups l where matchup_id='$M' and exists (select 1 from rosters r where r.matchup_id=l.matchup_id and r.user_id<>l.user_id and r.cast_name in (l.cold_open,l.commercial,l.live_sketch,l.weekend_update))")" "0" "no lineup holds the other player's cast"
eq "$(as "$C" "select count(*) from rosters")" "0" "outsider can't read rosters"
eq "$(as "$A" "select count(*) from rosters")" "12" "member can read rosters"
bad "$A" "insert into rosters (matchup_id,user_id,cast_name) values ('$M','$A','Hattie Moon')" "permission denied\|row-level security"

# Short-term matchups have no cast changes
S=$(ok "$B" "select create_matchup('emmett','short','S52E08',9)")
eq "$($PSQL -c "select weeks from matchups where id='$S'")" "1" "short-term is one show"
ok "$A" "select respond_invite('$S', true)" >/dev/null
bad "$A" "select claim_free_agent('$S','Mo Farrokh','Jules Okafor')" "only for long-term\|after the draft"
# Rest of season
R=$(ok "$A" "select create_matchup('priya','long','S52E08',0)")
eq "$($PSQL -c "select weeks from matchups where id='$R'")" "15" "rest of season = remaining shows"

[ $fail -eq 0 ] && echo "DB FLOW: ALL PASSED" || { echo "DB FLOW: FAILURES"; exit 1; }
