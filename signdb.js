// US road signs (MUTCD codes) the reader can recognise from the words on them, with the shape and colours
// each one has, so the map draws it the way it really looks. A sign with words that match nothing here is
// kept as what it says (a business, a street name, a place) rather than forced into a category.
// Entry: [code, name, test (regex on the read words, upper case), shape, background, letters, kind]
// shapes: octagon, triangle (yield, points down), diamond, rect (taller), wide (wider), pentagon, circle, shield, pennant, cross
var SIGNDB = (() => {
  const R = 'regulatory', W = 'warning', G = 'guide', S = 'school', C = 'construction', I = 'info', B = 'business';
  const red = '#c8202b', wht = '#f4f4f0', blk = '#111111', yel = '#ffd23c', grn = '#1f7a43', blu = '#1f4fa8', org = '#f58a1f', brn = '#6b3e1f', fyg = '#cfe82a';
  const T = [
    ['R1-1', 'Stop', /^STOP$|\bSTOP\b(?!.*AHEAD)/, 'octagon', red, wht, R],
    ['R1-2', 'Yield', /\bYIELD\b(?!.*(AHEAD|GREEN|PED))/, 'triangle', wht, red, R],
    ['R1-5b', 'Stop here for pedestrians', /STOP\s*(HERE\s*)?FOR\s*PED/, 'rect', wht, blk, R],
    ['R1-3P', 'All way', /\bALL ?WAY\b|\b4 ?WAY\b/, 'wide', red, wht, R],
    ['R2-1', 'Speed limit', /SPEED\s*(LIMIT|\d\d)|LIMIT\s*\d\d|\b\d\d\s*LIMIT/, 'rect', wht, blk, R],
    ['R2-4', 'Minimum speed', /MINIMUM\s*SPEED/, 'rect', wht, blk, R],
    ['R2-3P', 'Night speed limit', /\bNIGHT\b.*\bLIMIT\b/, 'rect', blk, wht, R],
    ['R2-6P', 'Fines higher', /FINES\s*(HIGHER|DOUBLE)/, 'wide', wht, blk, R],
    ['R3-1', 'No right turn', /NO\s*RIGHT\s*TURN/, 'rect', wht, blk, R],
    ['R3-2', 'No left turn', /NO\s*LEFT\s*TURN/, 'rect', wht, blk, R],
    ['R3-4', 'No U-turn', /NO\s*U[ -]?TURN/, 'rect', wht, blk, R],
    ['R3-3', 'No turns', /NO\s*TURNS/, 'rect', wht, blk, R],
    ['R3-7', 'Lane must turn', /LANE\s*MUST\s*TURN/, 'rect', wht, blk, R],
    ['R3-5', 'Lane use', /\bONLY\b/, 'rect', wht, blk, R],
    ['R3-9a', 'Center lane left turn only', /CENTER\s*LANE/, 'rect', wht, blk, R],
    ['R4-1', 'Do not pass', /DO\s*NOT\s*PASS/, 'rect', wht, blk, R],
    ['R4-3', 'Slower traffic keep right', /SLOWER\s*TRAFFIC/, 'rect', wht, blk, R],
    ['R4-16', 'Keep right except to pass', /KEEP\s*RIGHT\s*EXCEPT|EXCEPT\s*TO\s*PASS/, 'rect', wht, blk, R],
    ['R4-5', 'Trucks use right lane', /TRUCKS\s*USE/, 'rect', wht, blk, R],
    ['R4-7', 'Keep right', /KEEP\s*RIGHT/, 'rect', wht, blk, R],
    ['R4-8', 'Keep left', /KEEP\s*LEFT/, 'rect', wht, blk, R],
    ['R5-1', 'Do not enter', /DO\s*NOT\s*ENTER/, 'circle', red, wht, R],
    ['R5-1a', 'Wrong way', /WRONG\s*WAY/, 'wide', red, wht, R],
    ['R5-2', 'No trucks', /NO\s*TRUCKS/, 'rect', wht, blk, R],
    ['R6-1', 'One way', /ONE\s*WAY/, 'wide', blk, wht, R],
    ['R6-3', 'Divided highway', /DIVIDED/, 'rect', wht, blk, R],
    ['R7-1', 'No parking', /NO\s*PARKING|\bANY\s*TIME\b/, 'rect', wht, red, R],
    ['R7-4', 'No stopping', /NO\s*STOPPING/, 'rect', wht, red, R],
    ['R7-8', 'Accessible parking', /RESERVED\s*PARKING|ACCESSIBLE/, 'rect', wht, blu, R],
    ['R7-108', 'Parking time limit', /\b\d\s*HOUR\s*PARKING\b|\bPARKING\b.*\bHOUR|\bTIME\s*LIMIT\b|\b\d+\s*(MIN(UTES?)?|HR|HOUR)\s*(LIMIT|PARKING)/, 'rect', wht, grn, R],
    ['R7-107', 'Bus stop', /\bBUS\s*STOP\b/, 'rect', wht, grn, I],
    ['R7-201', 'Tow away zone', /TOW\s*AWAY/, 'rect', wht, red, R],
    ['R8-3', 'No parking (symbol)', /^P$/, 'rect', wht, red, R],
    ['R9-6', 'Bike lane', /BIKE\s*LANE/, 'rect', wht, blk, R],
    ['R9-3', 'No pedestrian crossing', /NO\s*PED/, 'rect', wht, blk, R],
    ['R10-11', 'No turn on red', /NO\s*TURN\s*ON\s*RED/, 'rect', wht, blk, R],
    ['R10-12', 'Left turn yield on green', /YIELD\s*ON\s*GREEN|LEFT\s*TURN\s*YIELD/, 'rect', wht, blk, R],
    ['R10-6', 'Stop here on red', /STOP\s*HERE/, 'rect', wht, blk, R],
    ['R10-3', 'Push button for walk', /PUSH\s*BUTTON|PUSH\s*TO/, 'rect', wht, blk, R],
    ['R10-15', 'Turning vehicles yield to pedestrians', /YIELD\s*TO\s*PED/, 'rect', wht, blk, R],
    ['R10-7', 'Do not block intersection', /DO\s*NOT\s*BLOCK|KEEP\s*CLEAR/, 'rect', wht, blk, R],
    ['R11-2', 'Road closed', /ROAD\s*CLOSED/, 'wide', wht, blk, R],
    ['R11-4', 'Road closed to thru traffic', /CLOSED\s*TO\s*THRU|LOCAL\s*TRAFFIC\s*ONLY/, 'wide', wht, blk, R],
    ['R12-1', 'Weight limit', /(WEIGHT|LOAD|AXLE|TONS?)\s*LIMIT|LIMIT\s*\d+\s*T(ONS?)?\b/, 'rect', wht, blk, R],
    ['R14-1', 'Truck route', /TRUCK\s*ROUTE/, 'wide', wht, blk, R],
    ['R16-1', 'Seat belt law', /BUCKLE\s*UP|SEAT\s*BELT/, 'rect', wht, blk, R],
    ['R3-17', 'HOV lane', /\bHOV\b|CARPOOL/, 'rect', wht, blk, R],
    ['R10-20a', 'Photo enforced', /PHOTO\s*ENFORCED|RED\s*LIGHT\s*CAMERA/, 'rect', wht, blk, R],
    ['W3-1', 'Stop ahead', /STOP\s*AHEAD/, 'diamond', yel, blk, W],
    ['W3-2', 'Yield ahead', /YIELD\s*AHEAD/, 'diamond', yel, blk, W],
    ['W3-3', 'Signal ahead', /SIGNAL\s*AHEAD/, 'diamond', yel, blk, W],
    ['W3-4', 'Be prepared to stop', /PREPARED\s*TO\s*STOP/, 'diamond', yel, blk, W],
    ['W3-5', 'Reduced speed ahead', /REDUCED\s*SPEED|SPEED\s*ZONE\s*AHEAD/, 'diamond', yel, blk, W],
    ['W4-2', 'Lane ends', /LANE\s*ENDS|RIGHT\s*LANE\s*ENDS|LEFT\s*LANE\s*ENDS/, 'diamond', yel, blk, W],
    ['W4-1', 'Merge', /\bMERGE\b/, 'diamond', yel, blk, W],
    ['W4-3', 'Added lane', /ADDED\s*LANE/, 'diamond', yel, blk, W],
    ['W5-2', 'Narrow bridge', /NARROW\s*BRIDGE/, 'diamond', yel, blk, W],
    ['W6-1', 'Divided highway begins', /DIVIDED\s*HIGHWAY\s*BEGINS|DIVIDED\s*HWY/, 'diamond', yel, blk, W],
    ['W6-3', 'Two way traffic', /TWO\s*WAY\s*TRAFFIC/, 'diamond', yel, blk, W],
    ['W8-1', 'Bump', /\bBUMP\b/, 'diamond', yel, blk, W],
    ['W8-2', 'Dip', /\bDIP\b/, 'diamond', yel, blk, W],
    ['W8-5', 'Slippery when wet', /SLIPPERY/, 'diamond', yel, blk, W],
    ['W8-13', 'Bridge ices before road', /BRIDGE\s*ICES/, 'diamond', yel, blk, W],
    ['W11-2', 'Pedestrian crossing', /\bPED\b|PEDESTRIAN|\bXING\b/, 'diamond', fyg, blk, W],
    ['W17-1', 'Speed hump', /\bHUMPS?\b/, 'diamond', yel, blk, W],
    ['W13-20', 'Your speed', /YOUR\s*SPEED/, 'rect', yel, blk, W],
    ['W11-7', 'Equestrian crossing', /EQUESTRIAN/, 'diamond', yel, blk, W],
    ['W11-3', 'Deer crossing', /\bDEER\b(\s*(XING|CROSSING))?/, 'diamond', yel, blk, W],
    ['W11-8', 'Fire station', /FIRE\s*STATION|EMERGENCY\s*VEHICLES/, 'diamond', yel, blk, W],
    ['W11-10', 'Truck crossing', /TRUCK\s*CROSSING|TRUCKS\s*ENTERING/, 'diamond', yel, blk, W],
    ['W12-1', 'Double arrow', /^<?->?$/, 'diamond', yel, blk, W],
    ['W12-2', 'Low clearance', /LOW\s*CLEARANCE|HEIGHT\s*LIMIT|\d+\s*FT\s*\d+\s*IN/, 'diamond', yel, blk, W],
    ['W13-1P', 'Advisory speed', /^\d{2}\s*M\.?P\.?H\.?$/, 'rect', yel, blk, W],
    ['W13-2', 'Exit speed', /EXIT\s*\d{2}\s*MPH|RAMP\s*(SPEED\s*)?\d{2}/, 'rect', yel, blk, W],
    ['W14-1', 'Dead end', /DEAD\s*END/, 'diamond', yel, blk, W],
    ['W14-2', 'No outlet', /NO\s*OUTLET/, 'diamond', yel, blk, W],
    ['W14-3', 'No passing zone', /NO\s*PASSING/, 'pennant', yel, blk, W],
    ['W1-8', 'Chevron', /^[<>]+$/, 'rect', yel, blk, W],
    ['W16-7P', 'Arrow plaque', /^(<-|->)$/, 'wide', yel, blk, W],
    ['W10-1', 'Railroad crossing ahead', /\bR\s*R\b|RAILROAD/, 'circle', yel, blk, W],
    ['R15-1', 'Railroad crossing', /RAILROAD\s*CROSSING/, 'cross', wht, blk, R],
    ['W20-1', 'Road work ahead', /ROAD\s*WORK|WORK\s*ZONE/, 'diamond', org, blk, C],
    ['W20-3', 'Road closed ahead', /CLOSED\s*AHEAD/, 'diamond', org, blk, C],
    ['W20-5', 'Lane closed ahead', /LANE\s*CLOSED/, 'diamond', org, blk, C],
    ['W20-7', 'Flagger ahead', /FLAGGER/, 'diamond', org, blk, C],
    ['W21-5', 'Shoulder work', /SHOULDER\s*(WORK|CLOSED)/, 'diamond', org, blk, C],
    ['G20-2', 'End road work', /END\s*ROAD\s*WORK/, 'wide', org, blk, C],
    ['M4-8', 'Detour', /DETOUR/, 'wide', org, blk, C],
    ['S1-1', 'School crossing', /\bSCHOOL\b(?!.*(SPEED|ZONE))/, 'pentagon', fyg, blk, S],
    ['S5-1', 'School speed limit', /SCHOOL.*(SPEED|ZONE)|WHEN\s*FLASHING|WHEN\s*CHILDREN/, 'rect', wht, blk, S],
    ['E5-1', 'Exit', /\bEXIT\s*\d{1,3}[A-C]?\b|^EXIT$/, 'wide', grn, wht, G],
    ['E1-5', 'Exit only', /EXIT\s*ONLY/, 'wide', yel, blk, G],
    ['D10-1', 'Mile marker', /\bMILE\s*\d{1,3}\b/, 'rect', grn, wht, G],
    ['D9-2', 'Hospital', /\bHOSPITAL\b|^H$/, 'rect', blu, wht, I],
    ['D9-18', 'Rest area', /REST\s*AREA/, 'wide', blu, wht, I],
    ['D9-7', 'Gas / food / lodging', /\bGAS\b|\bFOOD\b|\bLODGING\b/, 'wide', blu, wht, I],
    ['I-5', 'Airport', /AIRPORT/, 'wide', grn, wht, G],
    ['D1-1', 'Destination', /\bNORTH\b|\bSOUTH\b|\bEAST\b|\bWEST\b|\bDOWNTOWN\b|\bCITY\s*CENTER\b|\bNEXT\s*EXIT\b/, 'wide', grn, wht, G],
    ['M1-1', 'Interstate shield', /\bI-?\s?\d{1,3}\b|\bINTERSTATE\b/, 'shield', blu, wht, G],
    ['M1-4', 'US route shield', /\bUS\s?\d{1,3}\b/, 'shield', wht, blk, G],
    ['M1-5', 'State route', /\b(SR|SH|STATE|CO|HWY|ROUTE)\s?-?\d{1,3}\b/, 'circle', wht, blk, G],
    ['D3-1', 'Street name', /\b(ST|STREET|AVE|AVENUE|RD|ROAD|DR|DRIVE|BLVD|LN|(?<!\b(RIGHT|LEFT|THIS|BIKE|BUS|TRUCK|CENTER|TURN|ONE|ALL|NO|THE|NEXT) )(LANE|WAY)|CT|PKWY|PL|CIR|HWY|TRL|PKY)\b\.?/, 'wide', grn, wht, G],
    ['D11-1', 'Bike route', /BIKE\s*ROUTE/, 'rect', grn, wht, G],
  ];
  // Business and place signs: words that aren't traffic instructions. A few common chains help the reader
  // fix a bad letter or two (e.g. "STARBUCKS" read as "STARBUCKE").
  const CHAINS = ['MCDONALDS','STARBUCKS','TACO BELL','WENDYS','BURGER KING','SUBWAY','CHICK-FIL-A','CHIPOTLE','SONIC','DOMINOS','PIZZA HUT','KFC','ARBYS','DUNKIN','DAIRY QUEEN','JACK IN THE BOX','PANDA EXPRESS','IN-N-OUT','WHATABURGER','CULVERS','FIVE GUYS','POPEYES','LITTLE CAESARS','PANERA','DENNYS','IHOP','APPLEBEES','OLIVE GARDEN','WALMART','TARGET','COSTCO','WALGREENS','CVS','SAFEWAY','KING SOOPERS','HOME DEPOT','LOWES','SHELL','CONOCO','PHILLIPS 66','EXXON','CHEVRON','7-ELEVEN','CIRCLE K','QUIKTRIP','MAVERIK','LOVES','PILOT','FLYING J','AUTOZONE','O REILLY','CHASE','WELLS FARGO','BANK OF AMERICA','KING SOOPERS','SPROUTS','WHOLE FOODS','TRADER JOES','ALBERTSONS','KROGER','PUBLIX','HOLIDAY INN','HAMPTON','MARRIOTT','HILTON','BEST WESTERN','MOTEL 6','LA QUINTA'];
  function lev(a, b){ const m = a.length, n = b.length, d = Array.from({length: m+1}, (_, i) => [i]); for (let j=1;j<=n;j++) d[0][j] = j;
    for (let i=1;i<=m;i++) for (let j=1;j<=n;j++) d[i][j] = Math.min(d[i-1][j]+1, d[i][j-1]+1, d[i-1][j-1] + (a[i-1]===b[j-1]?0:1)); return d[m][n]; }
  // The words traffic signs are made of. One read with a letter wrong or missing ("LMIT", "PARSING", "SPEE2") is taken for the word it is nearest to; letters that
  // look alike count half. Only to find out which sign it is: what was read stays as it was read.
  const WORDS = [...new Set(T.map(e => e[2].source.match(/[A-Z]{4,}/g) || []).flat().concat('SPEED LIMIT AHEAD EXCEPT PASS TRUCKS PARKING TIME ZONE ENDS BEGIN BUSES RESERVED TOWAWAY PHOTO ENFORCED TRAFFIC WEIGHT TONS BRIDGE FLASHING LIGHTS PLACES'.split(' ')))].filter(w => w.length > 3);
  const LIKE = ['O0DQCGU', 'I1LTJ', 'S58B', 'EFPRB', 'MNHW', 'AR4', 'Z27', 'UVY', 'KXR'], near = (a, b) => a === b ? 0 : LIKE.some(g => g.includes(a) && g.includes(b)) ? 0.5 : 1;
  const dist = (a, b) => { let p = Array.from({length: b.length+1}, (_, j) => j); for (let i=1;i<=a.length;i++){ const q = [i]; for (let j=1;j<=b.length;j++) q[j] = Math.min(p[j] + 1, q[j-1] + 1, p[j-1] + near(a[i-1], b[j-1])); p = q; } return p[b.length]; };
  const seen = new Map(), word = w => { if (w.length < 4 || /^\d+$/.test(w) || WORDS.includes(w) || REAL.has(w)) return w; let q = seen.get(w); if (q != null) return q; let best = null, d1 = 9, d2 = 9; for (const v of WORDS){ if (Math.abs(v.length - w.length) > 2) continue; const d = dist(w, v); if (d < d1){ d2 = d1; d1 = d; best = v; } else if (d < d2) d2 = d; }
    q = best && d1 <= 0.26*best.length && d2 - d1 >= 0.5 ? best : w; if (seen.size > 500) seen.clear(); seen.set(w, q); return q; };
  // Real words that lie that near to one of these (SHOP: STOP, FIELD: YIELD, BOSTON: BUTTON), of the 37,000 most used English ones: they are what they are.
  // Without this list every coffee shop had a stop sign. (tools/signs/realwords.js makes it, tests/signwords.js checks it. How common a word is: wordfreq by R. Speer, CC BY-SA 4.0)
  const REAL = new Set('ABBA ABLE ABUSES ACES ACUTE ADMISSIBLE AHMAD AIDED AIME AIRPORTS AJAY ALIGHT ALLE ALTERING AREAS AREN ARENA ARES ARIA AROUSING ARROW ARTE ARYA ATOLL ATOP AUST AVENGE AVENGED AVENGER AVENUES AWRY AXLES BABS BACKING BADGE BAKE BAKING BANE BANKING BARING BARK BARKING BARRING BARRON BARROW BASES BASING BASS BEAD BEAL BEAST BEAT BEEP BEER BEET BEGAN BEGUN BEIGE BEIN BEIT BELA BELK BELL BELO BELTS BENDS BENIN BENT BEREAVED BEST BETTERING BIKER BIKES BING BITE BLACK BLACKS BLADDER BLADES BLAKE BLAMES BLAMING BLASTING BLAZES BLED BLIGHT BLOC BLOCH BLOCKS BLOGGER BLOGGING BLOWER BLOWERS BLUSHING BOCK BOLT BOLTON BOMB BONE BOOTH BOSH BOSTON BOTTOM BOULDER BOULTON BOUNTY BOWER BRACES BRAINS BRAKING BRAT BREA BREED BREEN BREST BRICE BRIDE BRIDGED BRIDGER BRIDGES BRIDGET BRIDLE BRIGGS BRIGHT BRITON BROAD BROCK BROWSING BRUINS BUCKLED BUCKLES BUCKLEY BUCKS BUGLE BULLET BUMPY BUMS BURN BURNS BURP BURTON BUSH BUSHES BUSS BUSSES BUST BUSTS BUTTONS BUXTON CAMERAS CAMP CAMPER CANE CANES CANTER CARESSING CARROLL CASS CAST CATERING CAUSED CENTERING CENTERS CENTRE CENTRO CHEEK CHEN CHICKEN CHILDRENS CHILDRESS CHOOSING CHOPPING CITE CITI CLARENCE CLASHING CLEAN CLEARANCES CLEARS CLEARY CLEFT CLERK CLIPPER CLIPPERS CLOCK CLOGGING CLONED CLOSE CLOSER CLOSES CLOSET CLOSING COBBLE CONE CONS CORK COSTING COTTON COUNT COUNTRY COUNTS COUPLE CRAMP CRATER CREED CREEKS CREEP CREST CROSSINGS CROWDING CROWNING CRUISING CRUSHING CUTLER DAMP DANE DANES DARROW DEAF DEAL DEAN DEDUCED DEEM DEEN DEEP DEERE DEFER DEFT DEIR DELVE DENIER DENSER DENTED DENVER DEPP DERIVE DESERTED DESERVE DESERVED DESERVES DETER DETOX DEVOUR DEXTER DIES DIKE DIME DING DIRE DISTRACT DISTRICTS DIVE DIVER DIVIDE DIVIDEND DIVIDER DIVIDES DOABLE DOCILE DODGING DONE DONS DOODLE DORK DOUBLED DOUBLES DOUBLY DOUBT DOUBTED DOUBTS DOUGIE DOWNTON DOWNTURN DOYLE DRAG DREAD DRESSING DRIVEL DRIVEN DRIVER DRIVES DROPPING DROVE DUMP DUMPS DUST DUTTON DYER EARNING EARRING EASE EASING EASY EATER EDIT EIGHT ELATION EMERGE EMERGENCE EMERGENT EMILE EMIT EMPRESS ENDEARING ENDER ENDO ENDORSED ENDURING ENFORCE ENFORCER ENFORCERS ENFORCES ENSURING ENTERS ENTICING ENTRE ESTATE ESTER EUSTON EXCEED EXCEL EXCERPT EXERT EXIST EXITS EXPERT FACES FAIRE FAKING FAME FARAWAY FARE FARMING FARROW FARTING FAST FASTING FEAST FEASTING FEAT FELL FELT FEST FIBRE FICKLE FIDE FIELD FIFE FIGHT FIGHTS FILES FINDS FINED FINER FINEST FINNS FINS FIRED FIRM FIRS FISHING FIVE FIVER FIVES FIXES FLAGGED FLAGGING FLAILING FLAKE FLAKES FLAMES FLAMING FLANKING FLAPPING FLARES FLARING FLEE FLIGHT FLIGHTS FLIPPER FLIPPERS FLOCK FLOGGING FLOOD FLOPPING FLOWER FLUSHING FOCAL FOLD FOND FOODS FOOL FOOT FOOTE FORCED FORE FORK FORTH FREAKED FRIDGE FRIGHT FRINGE FROSTING FUCKS FULTON FUNCTION FUSES GAMER GAMERS GEEK GENDER GENTLER GERD GETTER GILES GIVER GLOCK GOBBLE GONE GOOD GRAD GREED GREEK GREENE GREENS GREER GREET GROSSING GUMP GUNTER GUSH GUST HARE HARLOW HARROW HAST HEAP HEAR HEAT HEFT HEHE HEIGHTS HERA HERB HERD HERES HERO HERR HERS HIGHWAYS HIKE HINES HITHER HOCK HOLDER HOMES HONE HOOD HOOF HOOK HOOP HOPPING HOSPITABLE HOSPITALS HOST HOURS HOVE HUSH HUTTON ICED INACCESSIBLE INFORMED INTER IONS IVES JAGGER JAKE JAMES JANE JARRING JEEP JING JOAO JOES JOGGING JUAN JUDGING JUMP JUMPS JUNCTIONS JUST KANE KEEL KEEN KEEPS KELP KEMP KERR KETTERING KIND KING KINO KNIGHT KUSH LACE LACES LAGGING LAINE LAKER LAMB LAMBS LAME LAMPS LANA LANCE LAND LANDS LANG LANGE LASHING LASS LAST LATE LEAR LEAST LEFTY LEIGH LENDS LENT LETTERING LIFT LIKE LIMB LIME LIMITS LIMP LINES LING LIRE LIVER LOADING LOADS LOAF LOAN LOCALE LOCALS LOCK LOCKING LODGINGS LOFT LOGGING LONER LONGING LOOKING LOOMING LOOPING LOOSING LOOTING LORD LOUD LOUNGING LOWER LOWS LOYAL LUMP LUMPS LUSH LUST LYFT MALE MALES MANE MARGE MARKING MARLOW MARROW MASS MEAD MEADE MEAT MELT MENTORING MERE MERGED MERGER MERGES MERLE METERING MICE MIGHT MILA MILD MILEY MILF MILFS MILK MILL MILLE MILLS MILNE MILO MILOS MINE MINES MING MIST MITE MITES MIXES MOLE MOLES MONS MOOD MOOR MOPPING MORROW MOST MOUTH MULE MULES MULLET MUMPS MUSA MUSE MUSES MUSK MUSTY MUTT MUTTON MYLES NARROWS NAST NERF NEST NEWT NICHT NIGER NIGGER NIGH NIKE NILE NILES NINES NING NITE NODDING NONE NOOR NORAH NORTE OBSERVED OLLY OUST OUTLETS OUTSET OZONE PACES PACKING PACS PADDED PADS PAGES PAIRING PALACES PALS PANE PANES PANS PARKA PARKE PARKS PARR PARS PARTING PASO PAST PASTING PATS PATTON PAUSING PAWS PAYS PEAKING PEAT PEDESTRIANS PEED PEEKING PEEP PEER PEKING PELL PELT PEPPERED PERE PERSHING PEST PHOTON PHOTOS PICKLE PIECES PIKE PILE PILES PINES PING PIPE PISCES PISS PISSING PITY PLACE PLACEBO PLACED PLACER PLAGUES PLANE PLANES PLANING PLANNING PLAQUES PLATES PLIGHT PLUCK PLUSH POMP POPPING PORK POSES POSH POTION PREFERRED PREPAID PREPARE PREPARES PREPPED PRESERVE PRESERVED PRESERVES PRESSING PRIDE PRONG PROPPING PROTO PUGH PUMP PUMPS PURRING PUSHY PUTTIN QING RACES RACKING RAILROADS RAISING RAKING RAMA RAMI RAMPS RAMS RANKING REARED RECEIVED REDUCE REDUCES REEF REFERRED REGAINS REGIONS REINFORCED REINS RENDERING RENT RENTER REPAIRED REPRESS RESENTED RESERVE RESERVES RESET RESINS RESOLVED RESORTED RESTS REVENUE REVERED REVERSED REVERTED RICHER RIDER RIDGE RIFE RIGHTS RIKER RIND RING RIPE RISER RIVEN RIVERA RIVERS ROADS ROALD ROAM ROAN ROAR ROBBING ROCKS ROSES ROSH ROTE ROUGE ROUSE ROUSING ROUT ROUTED ROUTER ROUTES ROVER RUCK RUMP RUSH SAEED SANE SASS SCAT SCHOOLS SCOOPING SCOOT SCOPING SEAL SEAM SEAN SEAR SEAS SEATS SECT SEDUCED SEED SEEP SEER SELL SENDS SENT SEPT SERGE SERI SERVICE SERVICED SHAT SHEN SHIPPER SHIPPERS SHIPPING SHOOT SHOOTER SHOP SHOPPING SHOULD SHOULDA SHOULDERED SHOULDERS SHOULDNT SHOWER SHUDDER SICKLE SIGHT SIGHTS SIGMA SIGNALS SINAI SING SIPPING SKATE SKEET SKIPPER SKIPPING SLAPPING SLASHING SLATE SLEEPING SLIGHT SLIPPED SLIPPER SLIPPERS SLIPPING SLOB SLOP SLOPING SLOWED SMASHING SMILE SMILES SNAPPING SNOOPING SOBBING SOCAL SOLDER SONS SOONER SPARK SPARKING SPARRING SPAT SPATE SPED SPEEDS SPEEDY SPEER SPEND SPEWED SPIED SPLASHING STABBING STADE STAFFING STAGE STAGGER STAIR STAKE STALE STALIN STALLION STAMPING STANTON STARE STARRING STATED STATEN STATES STATIC STATIONS STATS STATUE STAVE STEED STEEL STEERING STEP STEPPING STIRRING STOCK STOCKING STOKER STOLL STOMP STOMPING STONER STONING STOOP STOPS STOR STORING STORMING STOW STOWED STRAPPING STRATTON STREEP STREETS STREP STRIPPING STRUCK STUB STUFFING SUMP SUTTON SWAPPING SWAT SWAY SWEAT TAKE TAPPING TATE TENDS TENS TERN TERRANCE TEXT THAD THEN THEO THERE THEY THIN THOU THUS TIDE TIGHT TIGHTS TILES TIMED TIMER TIMES TING TINS TIPPING TOAD TOIL TOLLS TOMB TOME TOMS TONES TONG TONGS TONI TONY TOPPING TOPPINGS TOPS TORN TOSS TOTS TOUS TOWER TOWNS TOYS TRACK TRACKS TRAMP TRASHING TRICK TRICKS TRIS TROLL TRUCE TRUNK TRUNKS TUCK TUES TUGGING TURD TURF TURIN TURK TURKS UBER UNPREPARED UREA URNS VAMP VANE VAST VEER VEHICLE VENTURING VENUE VERE VERGE VESICLES VICES VILE VINES VOCAL WANE WARRING WATERING WEEP WEIGHS WEIGHTS WEIGHTY WELCH WENT WEPT WERE WESTS WHERE WHEW WHEY WHOPPING WIELD WIEN WIGHT WILES WINES WING WIRE WITHER WONG WOOD WOOK WORD WORE WORKS WORM WORN WORT WORTH WREN WRIGHT WRING WRONGS XIANG YEAST YIELDS YING YODA YOGA YORK YOUD YOURE YOURS YOUS YOUTH ZINE ZING ZONED ZONES'.split(' '));
  const split = text => String(text||'').toUpperCase().replace(/[^A-Z0-9<>\- ]+/g, ' ').split(' ').filter(Boolean);
  // A real word may still be a traffic word that lost a letter at its end ("ROAD CLOSE"): cut
  const cut = w => { const L = WORDS.filter(v => v.length === w.length + 1 && v.startsWith(w)); return w.length > 3 && L.length === 1 && !WORDS.includes(w) ? L[0] : w; };
  // Words that stand on traffic signs, for telling whether a whole text is one
  const TRAF = new Set([...WORDS, ...T.flatMap(e => e[2].source.match(/[A-Z]{3,}/g) || []), ...'THE AND FOR ALL NOT USE OFF OUT ONE TWO END ARE WITH WHEN THIS FROM THREE FOUR SLOW LANES TURNING CROSS ONCOMING DOES MPH FEET MILES NEXT EACH BOTH SIDE SIDES DAYS HOURS MON FRI SAT SUN TRAIL CROSSWALK VEHICLE PEDS BICYCLES BICYCLE BIKES MAY FULL CURVE CURVES CURB SHARP STEEP GRADE GRAVEL PAVEMENT LOOSE UNEVEN SOFT ICE ICY WATER SIGNALS LIGHT CARS BEYOND POINT UNTIL SHARE AHEAD LEFT RIGHT CATTLE ELK HORSE ANIMALS OPEN RANGE FALLING ROCKS FALLEN DRIFTING GUSTY WINDS WET'.split(' ')]);
  // The words of guide signs, spelled right when a letter was misread ("EUT 184", "EIGHT LANE", "Pkvy"). Words that streets are often named after are left alone.
  const GUIDE = 'EXIT ONLY LANE LANES RIGHT LEFT MILE MILES NEXT NORTH SOUTH EAST WEST PKWY PARKWAY BLVD AVENUE STREET ROAD DRIVE AIRPORT DOWNTOWN HOSPITAL TRUCKS WEIGH STATION REST AREA SERVICES FOOD LODGING CENTER CITY EXPRESS TOLL LOCAL TRAFFIC BUSINESS DISTRICT COUNTY LIMIT CREEK RIVER LAKE PARK SCHOOL BRIDGE JUNCTION AHEAD BEGINS ENDS HIGHWAY'.split(' '),
    NAMES = new Set('MILL RIDGE HILL HILLS MAIN ROCK ROSE BEST NEST WELL WELLS BELL FORT PORT POINT GREEN BROOK FOREST GARDEN MEADOW MEADOWS SPRING SPRINGS VALLEY VIEW VISTA PINE PINES OAK OAKS CEDAR MAPLE ELM PEAK STONE WOOD WOODS FIELD FARM RANCH HORSE EAGLE HAWK FOX DEER BEAR WOLF WOLFE LION CASTLE FOUNDERS PLUM CRYSTAL PARKER FIRST SECOND THIRD FOURTH FIFTH SIXTH SEVENTH EIGHTH NINTH TENTH LIBERTY UNION GRAND SUMMIT CANYON MESA COAL GOLD SILVER IRON DATE GATE LOVE LIME LINE PALM BALL HALL WALL COLE DALE POLE TEST'.split(' '));
  const spell1 = (w, after) => { const U = w.toUpperCase(); if (!/^[A-Z]{3,}$/.test(U) || GUIDE.includes(U) || NAMES.has(U)) return w; let v = null; const lone = REAL.has(U) || WORDS.includes(U);
    if (/^\d{1,3}[A-C]?$/i.test(after || '') && /^(E.{0,2}T|.?XIT|EXI.|EX[IL]?)$/.test(U)) v = 'EXIT'; else if (/^PK.Y$/.test(U)) v = 'PKWY'; else if (/^(EIGHT|FIGHT|RIGH)$/.test(U) && /^LANES?$/i.test(after || '')) v = 'RIGHT'; else if (!lone) { const lim = U.length <= 4 ? 0.5 : U.length <= 6 ? 1 : 1.5; let d1 = 9, d2 = 9; for (const g of GUIDE){ if (Math.abs(g.length - U.length) > 1) continue; const d = dist(U, g); if (d < d1){ d2 = d1; d1 = d; v = g; } else if (d < d2) d2 = d; } if (!(d1 <= lim && d2 - d1 >= 0.5)) v = null; }
    return v == null ? w : w === U ? v : v[0] + v.slice(1).toLowerCase(); };
  const spell = text => { const A = String(text||'').split(/\s+/).filter(Boolean); return A.map((w, i) => spell1(w, A[i+1])).join(' '); };
  const PLATE = new Set('STOP ALL WAY WAYS TRAFFIC CROSS DOES NOT ONCOMING FROM LEFT RIGHT TURN TURNS TURNING ONLY EXCEPT THE FOR TWO THREE FOUR FIVE'.split(' ')), ONE = new Set(['W11-3', 'W11-2', 'W8-1', 'W8-2', 'W4-1', 'W10-1', 'S1-1', 'R3-5', 'D9-2', 'D9-7', 'D1-1', 'I-5']);
  // match(text, colour hint) -> {code, name, shape, bg, fg, kind, value, words: how many words of the text say so} or null
  function match(text, hint){
    const a = match1(text, hint); if (a && a.kind !== 'business' && a.code !== 'D3-1') return a;
    // Perhaps a letter was misread. That only counts when the whole text then reads like a traffic sign, and one word alone must be nearly right as it is.
    const W = split(text), try1 = (f, few) => { const V = W.map(f); if (V.every((v, i) => v === W[i])) return null; const big = V.filter(w => /[A-Z]{3,}/.test(w)), b = big.filter(w => TRAF.has(w)).length < big.length*0.75 || big.length === 1 && big[0].length < 6 && !(dist(W[V.indexOf(big[0])], big[0]) <= 0.5) ? null : match1(V.join(' '), hint); return b && b.kind !== 'business' && b.code !== 'D3-1' && (!few || b.words > 1) ? b : null; };
    return try1(word) || try1(cut, true) || a;
  }
  function match1(text, hint){
    const U = ' ' + String(text||'').toUpperCase().replace(/[^A-Z0-9<>\- ]+/g, ' ').replace(/\s+/g, ' ').trim() + ' ';
    if (U.trim().length < 1) return null;
    const num = U.match(/\b(\d{2})\b/);
    // the entry whose words cover the most of what was read wins ("EXIT ONLY" over "ONLY", "STOP HERE ON RED" over "STOP")
    const hits = [];
    for (const e of T){ const mm = U.trim().match(e[2]) || U.match(e[2]); if (mm) hits.push([mm[0].trim().length, e, mm[0].trim().split(' ').length]); }
    hits.sort((a, b) => b[0] - a[0]);
    const big = U.trim().split(' ').filter(w => /^[A-Z]{3,}$/.test(w)), street = hits.some(h => h[1][0] === 'D3-1') && big.length > 0 && !/\b(EXIT|MILES?|LANES?|NEXT)\b/.test(U);
    for (const [, [code, name, re, shape, bg, fg, kind], words] of hits){
      // "BUS STOP", "TRUCK STOP", "STOP N SHOP" are no stop signs: only what stands on one or on the plate below it may be there as well
      if (code === 'R1-1' && !big.every(w => PLATE.has(w)) || code === 'R1-3P' && /\bSTOP\b/.test(U)) continue;
      // One word that is on other signs too (DEER CREEK, HIGH SCHOOL, MEMBERS ONLY, AIRPORT BLVD): the others must be traffic words, and it must not be a street's name
      if (ONE.has(code) && (street || code !== 'D1-1' && code !== 'I-5' && !big.every(w => TRAF.has(w)))) continue;
      // a speed limit needs a believable number, which must not be tons, minutes or the speed you drive
      if (code === 'R2-1' && /\b(YOUR|RAMP|LOAD|WEIGHT|HEIGHT|AXLE|GROSS|TONS?|TIME|MIN|MINUTES?|HRS?|HOURS?|CURVE)\b/.test(U)) continue;
      if (code === 'R2-1' || code === 'R2-4' || code === 'S5-1'){ if (!num || +num[1] % 5 || +num[1] > 85) continue; return {code, name: name + ' ' + num[1], shape, bg, fg, kind, value: +num[1], words}; }
      const m = code === 'E5-1' ? U.match(/EXIT (\d{1,3}[A-C]?)/) : code === 'D10-1' ? U.match(/MILE (\d{1,3})/) : code === 'M1-1' ? U.match(/I-? ?(\d{1,3})/) : code === 'M1-4' ? U.match(/US ?(\d{1,3})/) : code === 'M1-5' ? U.match(/(?:SR|SH|STATE|CO|HWY|ROUTE) ?-?(\d{1,3})/) : null;
      const label = code === 'D3-1' ? String(text).trim().split(/\s+/).slice(0, 4).join(' ') : m ? ({'E5-1':'Exit ','D10-1':'Mile marker ','M1-1':'I-','M1-4':'US ','M1-5':'Route '}[code] + m[1]) : name;
      return {code, name: label, shape, bg, fg, kind, value: m ? m[1] : null, words};
    }
    // a lone 15..85 multiple of 5 on a white sign is a speed limit too far to read the words
    if (/^ \d{2} $/.test(U) && +U % 5 === 0 && +U >= 15 && +U <= 85 && hint !== 'yellow') return {code: 'R2-1', name: 'Speed limit ' + (+U), shape: 'rect', bg: wht, fg: blk, kind: R, value: +U};
    // businesses: close to a known name, or several real words that aren't traffic instructions
    const flat = U.trim().replace(/[^A-Z0-9 ]/g, '');
    for (const c of CHAINS){ const cc = c.replace(/[^A-Z0-9 ]/g, ''); if (flat.includes(cc) || (flat.length >= 4 && Math.abs(flat.length - cc.length) <= 2 && lev(flat, cc) <= Math.max(1, Math.floor(cc.length/6))))
      return {code: 'business', name: c.split(' ').map(w => w[0] + w.slice(1).toLowerCase()).join(' '), shape: 'wide', bg: null, fg: null, kind: B}; }
    if (/[A-Z]{4,}/.test(U) && (U.match(/[A-Z0-9]/g) || []).length >= 6) return {code: 'business', name: String(text).trim().slice(0, 40), shape: 'wide', bg: null, fg: null, kind: B};
    return null;
  }
  const same = (a, b) => a === b || !REAL.has(a) && !WORDS.includes(a) && a.length > 3 && b.length > 3 && Math.abs(a.length - b.length) < 3 && dist(a, b) <= 0.26*b.length;   // the same word, a letter misread at most (and not another word)
  return {match, same, spell, list: T.map(([code, name, , shape, bg, fg, kind]) => ({code, name, shape, bg, fg, kind}))};
})();
if (typeof module !== 'undefined') module.exports = SIGNDB;
