/*
 * OpenAE Copilot - After Effects ExtendScript Host Bridge (ES3)
 * Supports Adobe After Effects 2025 (v25.0) through 2027+ and newer.
 * All public APIs are namespaced on $.global.OpenAE to avoid collisions with other panels.
 */

(function (global) {
    function safeStr(v) {
        if (v === null || v === undefined) return "";
        try { return String(v); } catch (e) { return ""; }
    }

    function trimStr(s) {
        return safeStr(s).replace(/^\s+|\s+$/g, "");
    }

    function parseOpts(optionsJson) {
        if (!optionsJson) return {};
        if (typeof optionsJson === "object") return optionsJson;
        try {
            var parsed = JSON.parse(String(optionsJson));
            return (parsed && typeof parsed === "object") ? parsed : {};
        } catch (e) {
            return {};
        }
    }

    function ok(data) {
        data.ok = true;
        return JSON.stringify(data);
    }

    function fail(msg) {
        return JSON.stringify({ ok: false, error: safeStr(msg) });
    }

    function findComp(compId) {
        if (compId !== undefined && compId !== null && compId !== "") {
            var idNum = Number(compId);
            for (var i = 1; i <= app.project.numItems; i++) {
                var item = app.project.item(i);
                if (item instanceof CompItem && item.id === idNum) {
                    return item;
                }
            }
            return null;
        }
        if (app.project.activeItem && app.project.activeItem instanceof CompItem) {
            return app.project.activeItem;
        }
        return null;
    }

    function findLayer(comp, layerId) {
        if (!comp) return null;
        var idx = Number(layerId);
        if (idx >= 1 && idx <= comp.numLayers) {
            return comp.layer(idx);
        }
        for (var i = 1; i <= comp.numLayers; i++) {
            var lyr = comp.layer(i);
            if (lyr.name === String(layerId)) return lyr;
        }
        return null;
    }

    function getLayerType(layer) {
        try {
            if (layer instanceof TextLayer) return "text";
            if (layer instanceof ShapeLayer) return "shape";
            if (layer instanceof CameraLayer) return "camera";
            if (layer instanceof LightLayer) return "light";
            if (layer.nullLayer) return "null";
            if (layer.adjustmentLayer) return "adjustment";
            if (layer instanceof AVLayer) {
                if (layer.source instanceof CompItem) return "precomp";
                if (layer.source && layer.source.mainSource instanceof SolidSource) return "solid";
                if (layer.hasVideo) return "footage";
                if (layer.hasAudio) return "audio";
            }
        } catch (e) {}
        return "layer";
    }

    function isGroupProp(p) {
        try {
            var t = p.propertyType;
            return t === PropertyType.PROPERTY_GROUP || t === PropertyType.NAMED_GROUP || t === PropertyType.INDEXED_GROUP;
        } catch (e) { return false; }
    }

    function isLeafProp(p) {
        try { return p.propertyType === PropertyType.PROPERTY; } catch (e) { return false; }
    }

    function serializeValue(val) {
        if (val === null || val === undefined) return null;
        var t = typeof val;
        if (t === "number" || t === "boolean" || t === "string") return val;
        if (val instanceof Array) {
            var out = [];
            for (var i = 0; i < val.length; i++) {
                out.push(serializeValue(val[i]));
            }
            return out;
        }
        // TextDocument
        try {
            if (typeof val.text === "string") {
                return {
                    text: val.text,
                    font: safeStr(val.font),
                    fontSize: val.fontSize,
                    fillColor: val.applyFill ? val.fillColor : null
                };
            }
        } catch (e) {}
        return safeStr(val);
    }

    // Path segment of child idx under parent: "matchName#occurrence" (e.g. "ADBE Effect Parade#1/VIDEOCOPILOT OpticalFlares#2")
    function pathSeg(parent, idx) {
        var mm = "";
        var occ = 0;
        try {
            mm = safeStr(parent.property(idx).matchName);
            for (var s = 1; s <= idx; s++) {
                if (safeStr(parent.property(s).matchName) === mm) occ++;
            }
        } catch (e) {}
        return mm + "#" + (occ || 1);
    }

    function splitPathSeg(seg) {
        var m = /^(.*)#(\d+)$/.exec(seg);
        if (m) return { name: m[1], occ: Number(m[2]) };
        return { name: seg, occ: 0 };
    }

    function resolvePropertyByPath(layer, propPath) {
        if (!layer || !propPath) return null;
        var parts = String(propPath).split("/");
        var cur = layer;
        for (var i = 0; i < parts.length; i++) {
            var seg = trimStr(parts[i]);
            if (!seg) continue;
            var next = null;
            var sp = splitPathSeg(seg);
            if (sp.occ > 0 && cur.numProperties) {
                var seen = 0;
                var wantLow = sp.name.toLowerCase();
                for (var k = 1; k <= cur.numProperties; k++) {
                    var cand = cur.property(k);
                    if (safeStr(cand.matchName).toLowerCase() === wantLow || safeStr(cand.name).toLowerCase() === wantLow) {
                        seen++;
                        if (seen === sp.occ) { next = cand; break; }
                    }
                }
            }
            if (!next) {
                try { next = cur.property(seg); } catch (e) {}
            }
            if (!next && cur.numProperties) {
                var segLower = seg.toLowerCase();
                for (var j = 1; j <= cur.numProperties; j++) {
                    var child = cur.property(j);
                    if (safeStr(child.matchName).toLowerCase() === segLower || safeStr(child.name).toLowerCase() === segLower) {
                        next = child;
                        break;
                    }
                }
            }
            if (!next) return null;
            cur = next;
        }
        return cur;
    }

    function parseQueryGroups(q) {
        var groups = [];
        var low = trimStr(q).toLowerCase();
        if (!low) return groups;
        var parts = low.split("|");
        for (var g = 0; g < parts.length; g++) {
            var t = trimStr(parts[g]);
            if (t) groups.push(t.split(/\s+/));
        }
        return groups;
    }

    function matchQueryGroups(groups, hay) {
        if (groups.length === 0) return true;
        for (var i = 0; i < groups.length; i++) {
            var ok2 = true;
            for (var t = 0; t < groups[i].length; t++) {
                if (hay.indexOf(groups[i][t]) === -1) { ok2 = false; break; }
            }
            if (ok2) return true;
        }
        return false;
    }

    function layerSigOf(comp) {
        var parts = [];
        try {
            for (var j = 1; j <= comp.numLayers; j++) {
                var l = comp.layer(j);
                var fx = 0;
                var fxSub = 0;
                var masks = 0;
                var bm = "";
                try {
                    var fxg = l.property("ADBE Effect Parade");
                    if (fxg) {
                        fx = fxg.numProperties;
                        for (var q = 1; q <= fx; q++) fxSub += fxg.property(q).numProperties;
                    }
                } catch (e1) {}
                try { masks = l.property("ADBE Mask Parade").numProperties; } catch (e2) {}
                try { bm = String(l.blendingMode); } catch (e3) {}
                parts.push(l.index + ":" + l.name + ":" + fx + ":" + fxSub + ":" + masks + ":" + (l.enabled ? 1 : 0) + ":" + l.inPoint.toFixed(3) + ":" + l.outPoint.toFixed(3) + ":" + bm);
            }
        } catch (e) {}
        return parts.join("|");
    }

    function snapshotProject() {
        var comps = {};
        var totalLayers = 0;
        for (var i = 1; i <= app.project.numItems; i++) {
            var it = app.project.item(i);
            if (it instanceof CompItem) {
                var names = [];
                for (var j = 1; j <= it.numLayers; j++) {
                    names.push(it.layer(j).index + ":" + it.layer(j).name);
                }
                comps[it.id] = { name: it.name, numLayers: it.numLayers, layers: names, sig: layerSigOf(it) };
                totalLayers += it.numLayers;
            }
        }
        return { numItems: app.project.numItems, totalLayers: totalLayers, comps: comps };
    }

    function diffSnapshots(before, after) {
        var changes = [];
        if (after.numItems !== before.numItems) {
            changes.push("Project items: " + before.numItems + " -> " + after.numItems);
        }
        for (var id in after.comps) {
            if (!after.comps.hasOwnProperty(id)) continue;
            var a = after.comps[id];
            var b = before.comps[id];
            if (!b) {
                changes.push("Created comp '" + a.name + "' (ID " + id + ", " + a.numLayers + " layers)");
            } else if (a.numLayers !== b.numLayers || a.name !== b.name) {
                changes.push("Comp '" + a.name + "' layers: " + b.numLayers + " -> " + a.numLayers);
            } else if (a.sig !== b.sig) {
                changes.push("Comp '" + a.name + "' modified (layer effects/masks/timing/blend changed)");
            }
        }
        for (var bid in before.comps) {
            if (!before.comps.hasOwnProperty(bid)) continue;
            if (!after.comps[bid]) {
                changes.push("Removed comp '" + before.comps[bid].name + "' (ID " + bid + ")");
            }
        }
        return changes;
    }

    var OpenAE = {};

    // 1. Project overview
    OpenAE.projectOverview = function () {
        try {
            var proj = app.project;
            var activeComp = null;
            if (proj.activeItem && proj.activeItem instanceof CompItem) {
                var ac = proj.activeItem;
                activeComp = {
                    id: ac.id,
                    name: ac.name,
                    width: ac.width,
                    height: ac.height,
                    frameRate: ac.frameRate,
                    duration: ac.duration,
                    workAreaStart: ac.workAreaStart,
                    workAreaDuration: ac.workAreaDuration,
                    time: ac.time,
                    numLayers: ac.numLayers
                };
            }
            var comps = [];
            var footage = [];
            var folders = [];
            for (var i = 1; i <= proj.numItems; i++) {
                var item = proj.item(i);
                if (item instanceof CompItem) {
                    comps.push({
                        id: item.id,
                        name: item.name,
                        width: item.width,
                        height: item.height,
                        frameRate: item.frameRate,
                        duration: item.duration,
                        numLayers: item.numLayers
                    });
                } else if (item instanceof FolderItem) {
                    folders.push({ id: item.id, name: item.name, numItems: item.numItems });
                } else if (item instanceof FootageItem) {
                    footage.push({
                        id: item.id,
                        name: item.name,
                        width: item.width,
                        height: item.height,
                        duration: item.duration,
                        file: (item.file ? item.file.fsName : null)
                    });
                }
            }
            // Summarize installed third-party plugin categories & hero VFX plugins so AI immediately knows what pro plugins are available!
            var adobeCats = {
                "3d channel": 1, "audio": 1, "blur & sharpen": 1, "channel": 1, "color correction": 1,
                "distort": 1, "expression controls": 1, "generate": 1, "immersive video": 1, "keying": 1,
                "matte": 1, "noise & grain": 1, "obsolete": 1, "perspective": 1, "simulation": 1,
                "stylize": 1, "synthetic aperture": 1, "text": 1, "time": 1, "transition": 1, "utility": 1,
                "cinema 4d": 1, "mocha": 1, "cycorefx hd": 1, "color finesse": 1
            };
            var thirdPartyCats = {};
            var thirdPartyCatList = [];
            var heroPlugins = [];
            var heroKeywords = ["optical flare", "deep glow", "optical glow", "s_lensflare", "s_glow", "saber", "particular", "element", "shine", "starglow", "twitch", "rsmb", "looks", "uni."];
            var allFx = app.effects || [];
            for (var fxIdx = 0; fxIdx < allFx.length; fxIdx++) {
                var fxItem = allFx[fxIdx];
                var fxCat = safeStr(fxItem.category);
                var fxName = safeStr(fxItem.displayName);
                var fxMM = safeStr(fxItem.matchName);
                if (!fxCat || fxMM.indexOf("Pseudo/") === 0) continue;
                var fxCatLow = fxCat.toLowerCase();
                if (fxCatLow.indexOf("obsolete") !== -1) continue;
                if (!adobeCats[fxCatLow] && fxMM.indexOf("ADBE ") !== 0 && fxMM.indexOf("CC ") !== 0) {
                    if (!thirdPartyCats[fxCat]) {
                        thirdPartyCats[fxCat] = 1;
                        if (thirdPartyCatList.length < 30) thirdPartyCatList.push(fxCat);
                    }
                }
                if (heroPlugins.length < 25) {
                    var lowAll = (fxName + " " + fxMM).toLowerCase();
                    for (var hk = 0; hk < heroKeywords.length; hk++) {
                        if (lowAll.indexOf(heroKeywords[hk]) !== -1) {
                            heroPlugins.push({ name: fxName, category: fxCat, matchName: fxMM });
                            break;
                        }
                    }
                }
            }

            return ok({
                aeVersion: app.version,
                projectName: proj.file ? proj.file.name : "(Unsaved Project)",
                projectPath: proj.file ? proj.file.fsName : null,
                projectFolder: (proj.file && proj.file.parent) ? proj.file.parent.fsName : null,
                activeComp: activeComp,
                compositions: comps,
                footageCount: footage.length,
                footage: footage.slice(0, 60),
                folders: folders.slice(0, 40),
                totalEffectsInstalled: allFx.length,
                thirdPartyPluginCategories: thirdPartyCatList,
                notableProPlugins: heroPlugins
            });
        } catch (err) {
            return fail(err);
        }
    };

    // 2. List layers
    OpenAE.listLayers = function (optionsJson) {
        try {
            var opts = parseOpts(optionsJson);
            var comp = findComp(opts.compId);
            if (!comp) return fail("No active or matching composition found.");
            var offset = Math.max(0, Number(opts.offset) || 0);
            var limit = Math.max(1, Math.min(200, Number(opts.limit) || 50));
            var layers = [];
            var startIdx = offset + 1;
            var endIdx = Math.min(comp.numLayers, offset + limit);
            for (var i = startIdx; i <= endIdx; i++) {
                var lyr = comp.layer(i);
                var effects = [];
                try {
                    var fxGroup = lyr.property("ADBE Effect Parade");
                    if (fxGroup) {
                        for (var e = 1; e <= fxGroup.numProperties; e++) {
                            effects.push({
                                name: fxGroup.property(e).name,
                                matchName: fxGroup.property(e).matchName,
                                enabled: fxGroup.property(e).enabled
                            });
                        }
                    }
                } catch (ex) {}
                layers.push({
                    index: lyr.index,
                    name: lyr.name,
                    type: getLayerType(lyr),
                    enabled: lyr.enabled,
                    locked: lyr.locked,
                    solo: lyr.solo,
                    shy: lyr.shy,
                    threeDLayer: lyr.threeDLayer,
                    parentIndex: lyr.parent ? lyr.parent.index : null,
                    inPoint: lyr.inPoint,
                    outPoint: lyr.outPoint,
                    startTime: lyr.startTime,
                    selected: lyr.selected,
                    effects: effects
                });
            }
            return ok({
                compId: comp.id,
                compName: comp.name,
                totalLayers: comp.numLayers,
                offset: offset,
                limit: limit,
                hasMore: endIdx < comp.numLayers,
                layers: layers
            });
        } catch (err) {
            return fail(err);
        }
    };

    // 3. Get properties (search by query across layers)
    OpenAE.getProperties = function (optionsJson) {
        try {
            var opts = parseOpts(optionsJson);
            var comp = findComp(opts.compId);
            if (!comp) return fail("No active or matching composition found.");
            var query = trimStr(opts.query).toLowerCase();
            var rawGroups = query ? query.split("|") : [];
            var queryGroups = [];
            for (var g = 0; g < rawGroups.length; g++) {
                var gt = trimStr(rawGroups[g]);
                if (gt) queryGroups.push(gt.split(/\s+/));
            }
            var layerIds = opts.layerIds || null;
            var maxResults = Math.max(1, Math.min(200, Number(opts.limit) || 60));
            var results = [];

            function matchesQuery(nameLower, matchLower, pathLower) {
                if (queryGroups.length === 0) return true;
                var combined = nameLower + " " + matchLower + " " + pathLower;
                for (var i = 0; i < queryGroups.length; i++) {
                    var tokens = queryGroups[i];
                    var allMatch = true;
                    for (var t = 0; t < tokens.length; t++) {
                        if (combined.indexOf(tokens[t]) === -1) {
                            allMatch = false;
                            break;
                        }
                    }
                    if (allMatch) return true;
                }
                return false;
            }

            function walk(prop, layerIdx, layerName, parentPath, depth) {
                if (results.length >= maxResults || depth > 7) return;
                var nm = safeStr(prop.name);
                var mm = safeStr(prop.matchName);
                var curPath = parentPath;
                if (isLeafProp(prop)) {
                    if (matchesQuery(nm.toLowerCase(), mm.toLowerCase(), curPath.toLowerCase())) {
                        var v = null;
                        try { v = serializeValue(prop.value); } catch (e) {}
                        results.push({
                            layerIndex: layerIdx,
                            layerName: layerName,
                            name: nm,
                            matchName: mm,
                            path: curPath,
                            value: v,
                            numKeys: prop.numKeys || 0,
                            expressionEnabled: !!prop.expressionEnabled
                        });
                    }
                } else if (isGroupProp(prop)) {
                    var num = 0;
                    try { num = prop.numProperties || 0; } catch (e) {}
                    for (var k = 1; k <= num; k++) {
                        if (results.length >= maxResults) break;
                        walk(prop.property(k), layerIdx, layerName, curPath + "/" + pathSeg(prop, k), depth + 1);
                    }
                }
            }

            for (var i = 1; i <= comp.numLayers; i++) {
                if (results.length >= maxResults) break;
                var lyr = comp.layer(i);
                if (layerIds && layerIds.length) {
                    var found = false;
                    for (var li = 0; li < layerIds.length; li++) {
                        if (Number(layerIds[li]) === lyr.index) { found = true; break; }
                    }
                    if (!found) continue;
                }
                for (var p = 1; p <= lyr.numProperties; p++) {
                    if (results.length >= maxResults) break;
                    walk(lyr.property(p), lyr.index, lyr.name, pathSeg(lyr, p), 1);
                }
            }

            return ok({ compId: comp.id, count: results.length, properties: results });
        } catch (err) {
            return fail(err);
        }
    };

    // 4. Scan property tree
    OpenAE.scanPropertyTree = function (optionsJson) {
        try {
            var opts = parseOpts(optionsJson);
            var comp = findComp(opts.compId);
            if (!comp) return fail("No active or matching composition found.");
            var layer = findLayer(comp, opts.layerId);
            if (!layer) return fail("Layer not found: " + opts.layerId);

            var startNode = opts.path ? resolvePropertyByPath(layer, opts.path) : layer;
            if (!startNode) return fail("Property path not found: " + opts.path);

            var maxDepth = Math.max(1, Math.min(8, Number(opts.depth) || 3));
            var limit = Math.max(1, Math.min(300, Number(opts.limit) || 120));
            var offset = Math.max(0, Number(opts.offset) || 0);
            var qGroups = parseQueryGroups(opts.query);
            var matched = [];
            var visited = 0;

            function traverse(node, curPath, depth) {
                if (visited > 5000 || depth > maxDepth) return;
                var count = 0;
                try { count = node.numProperties || 0; } catch (e) {}
                for (var i = 1; i <= count; i++) {
                    if (visited > 5000) break;
                    visited++;
                    var ch = node.property(i);
                    var mm = safeStr(ch.matchName);
                    var nm = safeStr(ch.name);
                    var seg = pathSeg(node, i);
                    var nextPath = curPath ? (curPath + "/" + seg) : seg;
                    var group = isGroupProp(ch);
                    if (matchQueryGroups(qGroups, (nm + " " + mm + " " + nextPath).toLowerCase())) {
                        matched.push({ node: ch, entry: { name: nm, matchName: mm, path: nextPath, isGroup: group } });
                    }
                    if (group && depth < maxDepth) {
                        traverse(ch, nextPath, depth + 1);
                    }
                }
            }

            traverse(startNode, opts.path || "", 1);
            var nodes = [];
            var endIdx = Math.min(matched.length, offset + limit);
            for (var m = offset; m < endIdx; m++) {
                var en = matched[m].entry;
                var nd = matched[m].node;
                if (en.isGroup) {
                    try { en.numProperties = nd.numProperties || 0; } catch (e4) {}
                } else {
                    try { en.value = serializeValue(nd.value); } catch (e5) {}
                    try { en.numKeys = nd.numKeys || 0; } catch (e6) {}
                }
                nodes.push(en);
            }
            return ok({
                compId: comp.id,
                layerIndex: layer.index,
                layerName: layer.name,
                total: matched.length,
                offset: offset,
                hasMore: endIdx < matched.length,
                nodes: nodes
            });
        } catch (err) {
            return fail(err);
        }
    };

    // 5. Inspect property capabilities
    OpenAE.inspectPropertyCapabilities = function (optionsJson) {
        try {
            var opts = parseOpts(optionsJson);
            var comp = findComp(opts.compId);
            if (!comp) return fail("No active or matching composition found.");
            var layer = findLayer(comp, opts.layerId);
            if (!layer) return fail("Layer not found.");
            var prop = resolvePropertyByPath(layer, opts.path);
            if (!prop) return fail("Property not found at path: " + opts.path);

            var info = {
                name: safeStr(prop.name),
                matchName: safeStr(prop.matchName),
                isGroup: isGroupProp(prop),
                canVaryOverTime: false,
                canSetExpression: false,
                isTimeVarying: false,
                numKeys: 0,
                value: null,
                minValue: null,
                maxValue: null
            };
            try { info.canVaryOverTime = !!prop.canVaryOverTime; } catch (e) {}
            try { info.canSetExpression = !!prop.canSetExpression; } catch (e) {}
            try { info.isTimeVarying = !!prop.isTimeVarying; } catch (e) {}
            try { info.numKeys = prop.numKeys || 0; } catch (e) {}
            try { info.value = serializeValue(prop.value); } catch (e) {}
            if (safeStr(prop.matchName) !== "ADBE Text Document") {
                try { if (prop.hasMin) info.minValue = prop.minValue; } catch (e) {}
                try { if (prop.hasMax) info.maxValue = prop.maxValue; } catch (e) {}
            }
            return ok(info);
        } catch (err) {
            return fail(err);
        }
    };

    // 6. Get keyframes
    OpenAE.getKeyframes = function (optionsJson) {
        try {
            var opts = parseOpts(optionsJson);
            var comp = findComp(opts.compId);
            if (!comp) return fail("No active or matching composition found.");

            if (opts.layerId && opts.path) {
                var lyr = findLayer(comp, opts.layerId);
                if (!lyr) return fail("Layer not found.");
                var prop = resolvePropertyByPath(lyr, opts.path);
                if (!prop) return fail("Property not found.");
                var keys = [];
                for (var k = 1; k <= prop.numKeys; k++) {
                    var keyData = {
                        index: k,
                        time: prop.keyTime(k),
                        value: serializeValue(prop.keyValue(k)),
                        inType: safeStr(prop.keyInInterpolationType(k)),
                        outType: safeStr(prop.keyOutInterpolationType(k))
                    };
                    keys.push(keyData);
                }
                return ok({ layerIndex: lyr.index, path: opts.path, numKeys: prop.numKeys, keyframes: keys });
            }

            // Otherwise scan animated properties across layers
            var animated = [];
            function scanAnim(node, lyrIdx, lyrName, curPath, depth) {
                if (animated.length >= 150 || depth > 7) return;
                if (isLeafProp(node)) {
                    if (node.numKeys > 0) {
                        animated.push({
                            layerIndex: lyrIdx,
                            layerName: lyrName,
                            name: safeStr(node.name),
                            path: curPath,
                            numKeys: node.numKeys,
                            firstTime: node.keyTime(1),
                            lastTime: node.keyTime(node.numKeys)
                        });
                    }
                } else if (isGroupProp(node)) {
                    var cnt = 0;
                    try { cnt = node.numProperties || 0; } catch (e) {}
                    for (var j = 1; j <= cnt; j++) {
                        var ch = node.property(j);
                        var np = curPath + "/" + pathSeg(node, j);
                        scanAnim(ch, lyrIdx, lyrName, np, depth + 1);
                    }
                }
            }
            for (var i = 1; i <= comp.numLayers; i++) {
                var l = comp.layer(i);
                if (opts.layerId && Number(opts.layerId) !== l.index) continue;
                for (var p = 1; p <= l.numProperties; p++) {
                    var ch = l.property(p);
                    scanAnim(ch, l.index, l.name, pathSeg(l, p), 1);
                }
            }
            return ok({ compId: comp.id, animatedProperties: animated });
        } catch (err) {
            return fail(err);
        }
    };

    // 7. Get expressions
    OpenAE.getExpressions = function (optionsJson) {
        try {
            var opts = parseOpts(optionsJson);
            var comp = findComp(opts.compId);
            if (!comp) return fail("No active or matching composition found.");
            var exprs = [];
            function walkExpr(node, lyrIdx, lyrName, curPath, depth) {
                if (exprs.length >= 120 || depth > 7) return;
                if (isLeafProp(node)) {
                    try {
                        if (node.canSetExpression && node.expression && node.expression.length > 0) {
                            exprs.push({
                                layerIndex: lyrIdx,
                                layerName: lyrName,
                                name: safeStr(node.name),
                                path: curPath,
                                enabled: !!node.expressionEnabled,
                                error: safeStr(node.expressionError),
                                expression: node.expression
                            });
                        }
                    } catch (e) {}
                } else if (isGroupProp(node)) {
                    var cnt = 0;
                    try { cnt = node.numProperties || 0; } catch (e) {}
                    for (var j = 1; j <= cnt; j++) {
                        var ch = node.property(j);
                        var np = curPath + "/" + pathSeg(node, j);
                        walkExpr(ch, lyrIdx, lyrName, np, depth + 1);
                    }
                }
            }
            for (var i = 1; i <= comp.numLayers; i++) {
                var l = comp.layer(i);
                if (opts.layerIds && opts.layerIds.length) {
                    var match = false;
                    for (var k = 0; k < opts.layerIds.length; k++) {
                        if (Number(opts.layerIds[k]) === l.index) { match = true; break; }
                    }
                    if (!match) continue;
                }
                for (var p = 1; p <= l.numProperties; p++) {
                    var ch = l.property(p);
                    walkExpr(ch, l.index, l.name, pathSeg(l, p), 1);
                }
            }
            return ok({ compId: comp.id, count: exprs.length, expressions: exprs });
        } catch (err) {
            return fail(err);
        }
    };

    // 8. List installed AE effects with | OR-groups, multi-word AND tokens, and relevance scoring
    function scoreEffectGroup(fx, groupText, tokens) {
        for (var t = 0; t < tokens.length; t++) {
            if (fx.searchable.indexOf(tokens[t]) === -1) return -1;
        }
        if (fx.nameLow === groupText) return 1000;
        if (fx.mmLow === groupText) return 950;
        if (fx.nameLow.indexOf(groupText) === 0) return 900;
        if (fx.mmLow.indexOf(groupText) === 0) return 850;
        if (fx.nameLow.indexOf(groupText) !== -1) return 800;
        if (fx.mmLow.indexOf(groupText) !== -1) return 750;
        if (fx.catLow === groupText) return 700;
        if (fx.catLow.indexOf(groupText) !== -1) return 650;
        var score = 100;
        for (var s = 0; s < tokens.length; s++) {
            var tok = tokens[s];
            if (fx.nameLow.indexOf(tok) !== -1) score += 40;
            if (fx.mmLow.indexOf(tok) !== -1) score += 30;
            if (fx.catLow.indexOf(tok) !== -1) score += 20;
        }
        return score;
    }

    OpenAE.listEffects = function (optionsJson) {
        try {
            var opts = parseOpts(optionsJson);
            var queryRaw = trimStr(opts.query).toLowerCase();
            var category = trimStr(opts.category).toLowerCase();
            var includeObsolete = opts.includeObsolete === true;
            var offset = Math.max(0, Number(opts.offset) || 0);
            var limit = Math.max(1, Math.min(200, Number(opts.limit) || 50));
            var all = app.effects || [];

            var groups = [];
            if (queryRaw) {
                var rawParts = queryRaw.split("|");
                for (var g = 0; g < rawParts.length; g++) {
                    var gt = trimStr(rawParts[g]).replace(/\s+/g, " ");
                    if (gt) groups.push({ text: gt, tokens: gt.split(" ") });
                }
            }

            var scored = [];
            for (var i = 0; i < all.length; i++) {
                var fx = all[i];
                var name = safeStr(fx.displayName);
                var cat = safeStr(fx.category);
                var mm = safeStr(fx.matchName);
                var isInternal = !cat || mm.indexOf("Pseudo/") === 0;
                if (isInternal && opts.scope !== "all") continue;
                var obsolete = cat.toLowerCase().indexOf("obsolete") !== -1 || name.toLowerCase().indexOf("(obsolete)") !== -1;
                if (!includeObsolete && obsolete) continue;
                if (category && cat.toLowerCase().indexOf(category) === -1) continue;

                var rec = {
                    name: name,
                    category: cat,
                    matchName: mm,
                    version: safeStr(fx.version),
                    nameLow: name.toLowerCase(),
                    catLow: cat.toLowerCase(),
                    mmLow: mm.toLowerCase(),
                    isThirdParty: (mm.indexOf("ADBE ") !== 0 && mm.indexOf("CC ") !== 0 && !isInternal),
                    srcIdx: i
                };
                rec.searchable = rec.nameLow + " " + rec.catLow + " " + rec.mmLow;

                var best = groups.length > 0 ? -1 : 0;
                for (var gi = 0; gi < groups.length; gi++) {
                    var sc = scoreEffectGroup(rec, groups[gi].text, groups[gi].tokens);
                    if (sc > best) best = sc;
                }
                if (groups.length > 0 && best < 0) continue;
                // Slightly boost pro third-party plugins on ties so Optical Flares / Deep Glow / Sapphire surface cleanly
                if (rec.isThirdParty) best += 15;
                scored.push({ rec: rec, score: best });
            }

            if (groups.length > 0) {
                scored.sort(function (a, b) {
                    if (b.score !== a.score) return b.score - a.score;
                    return a.rec.srcIdx - b.rec.srcIdx;
                });
            }

            var page = [];
            var endIdx = Math.min(scored.length, offset + limit);
            for (var p = offset; p < endIdx; p++) {
                var r = scored[p].rec;
                page.push({ name: r.name, category: r.category, matchName: r.matchName, version: r.version, thirdParty: r.isThirdParty });
            }

            return ok({
                total: all.length,
                filtered: scored.length,
                offset: offset,
                limit: limit,
                hasMore: endIdx < scored.length,
                effects: page
            });
        } catch (err) {
            return fail(err);
        }
    };

    // 9. Search project layers across all comps
    OpenAE.searchProject = function (optionsJson) {
        try {
            var opts = parseOpts(optionsJson);
            var q = trimStr(opts.query).toLowerCase();
            if (!q) return fail("query is required");
            var hits = [];
            for (var i = 1; i <= app.project.numItems; i++) {
                var item = app.project.item(i);
                if (item instanceof CompItem) {
                    for (var j = 1; j <= item.numLayers; j++) {
                        var l = item.layer(j);
                        if (safeStr(l.name).toLowerCase().indexOf(q) !== -1) {
                            hits.push({
                                compId: item.id,
                                compName: item.name,
                                layerIndex: l.index,
                                layerName: l.name,
                                type: getLayerType(l)
                            });
                            if (hits.length >= 100) break;
                        }
                    }
                }
                if (hits.length >= 100) break;
            }
            return ok({ query: q, count: hits.length, matches: hits });
        } catch (err) {
            return fail(err);
        }
    };

    function countOccurrences(hay, needle) {
        if (!needle) return 0;
        var c = 0;
        var pos = 0;
        while (true) {
            var i = hay.indexOf(needle, pos);
            if (i === -1) break;
            c++;
            pos = i + needle.length;
        }
        return c;
    }

    function getRecoveryStore() {
        if (!$.global.__openaeRecovery) $.global.__openaeRecovery = { seq: 0, items: {} };
        return $.global.__openaeRecovery;
    }

    function scanExprErrorsIn(node, lyr, comp, curPath, depth, out, budget) {
        if (out.length >= 15 || budget.n <= 0 || depth > 7) return;
        budget.n--;
        if (isLeafProp(node)) {
            try {
                if (node.canSetExpression && node.expression && node.expression.length > 0) {
                    var er = safeStr(node.expressionError);
                    if (er) {
                        out.push({
                            comp: comp.name,
                            layerIndex: lyr.index,
                            layerName: lyr.name,
                            property: safeStr(node.name),
                            path: curPath,
                            error: er.slice(0, 220)
                        });
                    }
                }
            } catch (e) {}
        } else if (isGroupProp(node)) {
            var cnt = 0;
            try { cnt = node.numProperties || 0; } catch (e2) {}
            for (var j = 1; j <= cnt; j++) {
                if (out.length >= 15 || budget.n <= 0) break;
                scanExprErrorsIn(node.property(j), lyr, comp, curPath + "/" + pathSeg(node, j), depth + 1, out, budget);
            }
        }
    }

    function collectExpressionErrors(before, after) {
        var out = [];
        var budget = { n: 6000 };
        var ids = [];
        for (var id in after.comps) {
            if (!after.comps.hasOwnProperty(id)) continue;
            var b = before.comps[id];
            if (!b || b.sig !== after.comps[id].sig) ids.push(Number(id));
        }
        try {
            if (app.project.activeItem && app.project.activeItem instanceof CompItem) {
                var aid = app.project.activeItem.id;
                var dup = false;
                for (var d = 0; d < ids.length; d++) if (ids[d] === aid) dup = true;
                if (!dup) ids.push(aid);
            }
        } catch (eA) {}
        for (var c = 0; c < ids.length; c++) {
            var comp = null;
            try { comp = app.project.itemByID(ids[c]); } catch (eI) {}
            if (!comp || !(comp instanceof CompItem)) continue;
            for (var li = 1; li <= comp.numLayers; li++) {
                if (out.length >= 15 || budget.n <= 0) break;
                var lyr = comp.layer(li);
                for (var p = 1; p <= lyr.numProperties; p++) {
                    if (out.length >= 15 || budget.n <= 0) break;
                    scanExprErrorsIn(lyr.property(p), lyr, comp, pathSeg(lyr, p), 1, out, budget);
                }
            }
        }
        return out;
    }

    // 10. Run ExtendScript in one Undo group. On failure: auto-rollback, return recoveryId; retry with { recoveryId, edits }.
    OpenAE.runExtendScript = function (optionsJson) {
        var opts = parseOpts(optionsJson);
        var code = safeStr(opts.code || opts.script);
        var undoName = safeStr(opts.undoName || "OpenAE Copilot Action");
        var store = getRecoveryStore();
        var usedRecoveryId = null;

        if (opts.recoveryId) {
            var rec = store.items[String(opts.recoveryId)];
            if (!rec) return fail("Unknown or expired recoveryId: " + opts.recoveryId + ". Send the full corrected 'code' instead.");
            var edits = opts.edits;
            if (!(edits instanceof Array) || edits.length === 0) {
                return fail("recoveryId requires a non-empty 'edits' array of { oldText, newText }. Never rerun an unchanged script.");
            }
            code = rec.code;
            if (!opts.undoName) undoName = rec.undoName;
            for (var ei = 0; ei < edits.length; ei++) {
                var ed = edits[ei] || {};
                var oldT = safeStr(ed.oldText);
                var newT = (ed.newText === undefined || ed.newText === null) ? "" : String(ed.newText);
                var occ = countOccurrences(code, oldT);
                if (!oldT || occ !== 1) {
                    return fail("Edit #" + (ei + 1) + ": oldText must match exactly one place in the failed script (matched " + occ + "). Use a longer unique snippet.");
                }
                code = code.split(oldT).join(newT);
            }
            usedRecoveryId = String(opts.recoveryId);
        }
        if (!trimStr(code)) return fail("No ExtendScript code provided. Pass 'code', or 'recoveryId' + 'edits'.");

        var logs = [];
        var origWriteLn = $.writeln;
        $.writeln = function (msg) {
            logs.push(safeStr(msg));
            try { origWriteLn.call($, msg); } catch (e) {}
        };

        var before = snapshotProject();
        var resultVal = null;
        var runError = null;
        var undoStarted = false;

        try {
            app.beginUndoGroup(undoName);
            undoStarted = true;
            var fn = new Function("log", code);
            resultVal = fn(function (m) { logs.push(safeStr(m)); });
        } catch (err) {
            runError = {
                message: safeStr(err.message || err),
                line: err.line || null,
                name: safeStr(err.name || "Error")
            };
        } finally {
            if (undoStarted) {
                try { app.endUndoGroup(); } catch (e) {}
            }
            $.writeln = origWriteLn;
        }

        var after = snapshotProject();
        var diff = diffSnapshots(before, after);

        if (runError) {
            var rolledBack = false;
            var rollbackNote = "";
            if (diff.length > 0) {
                try {
                    app.executeCommand(16);
                    var afterUndo = snapshotProject();
                    if (diffSnapshots(before, afterUndo).length === 0) {
                        rolledBack = true;
                        diff = [];
                    } else {
                        rollbackNote = "Auto-rollback was incomplete; partial changes remain (see diff).";
                        diff = diffSnapshots(before, afterUndo);
                    }
                } catch (eUndo) {
                    rollbackNote = "Auto-rollback failed: " + safeStr(eUndo);
                }
            } else {
                rolledBack = true;
            }

            var lineContext = "";
            try {
                if (runError.line && runError.line > 0) {
                    var codeLines = code.split(/\r?\n/);
                    var idx = runError.line - 1;
                    var cand = codeLines[idx] || codeLines[idx - 2] || "";
                    if (cand) lineContext = " | Code: " + trimStr(cand).slice(0, 140);
                }
            } catch (eLine) {}

            store.seq++;
            var newId = "r" + store.seq;
            store.items[newId] = { code: code, undoName: undoName };
            try { delete store.items["r" + (store.seq - 10)]; } catch (ePrune) {}

            return JSON.stringify({
                ok: false,
                error: runError.name + (runError.line ? (" (line " + runError.line + ")") : "") + ": " + runError.message + lineContext,
                recoveryId: newId,
                rolledBack: rolledBack,
                hint: rolledBack
                    ? "All changes from this script were rolled back (project is clean). Fix it by calling run_extendscript({ recoveryId: \"" + newId + "\", edits: [{ oldText, newText }] }) with exact unique oldText snippets - do NOT resend the whole script."
                    : (rollbackNote + " Fix partial changes from the diff, or patch via recoveryId + edits."),
                diagnostics: logs,
                diff: diff
            });
        }

        if (usedRecoveryId) {
            try { delete store.items[usedRecoveryId]; } catch (eDel) {}
        }

        var exprErrors = [];
        try { exprErrors = collectExpressionErrors(before, after); } catch (eExpr) {}

        var payload = {
            result: serializeValue(resultVal),
            diagnostics: logs,
            diff: diff,
            expressionErrors: exprErrors
        };
        if (exprErrors.length > 0) {
            payload.warning = "Script ran, but " + exprErrors.length + " expression(s) report errors - fix them now (see expressionErrors).";
        }
        return ok(payload);
    };

    // 11. Async-safe AE 2025/2026+ frame rendering (saveFrameToPng renders asynchronously after evalScript returns!)
    function computeSampleTimes(startSec, durSec, requestedTimes, requestedCount) {
        if (requestedTimes && requestedTimes instanceof Array && requestedTimes.length > 0) {
            var clean = [];
            for (var i = 0; i < Math.min(10, requestedTimes.length); i++) {
                var tv = Number(requestedTimes[i]);
                if (!isNaN(tv)) clean.push(tv);
            }
            if (clean.length > 0) return clean;
        }
        var count = Number(requestedCount) || (durSec <= 4 ? 6 : 8);
        if (count < 1) count = 1;
        if (count > 10) count = 10;
        if (count === 1 || durSec <= 0.05) return [startSec];
        var out = [];
        var safeDur = Math.max(0.05, durSec - 0.04);
        for (var k = 0; k < count; k++) {
            var frac = k / (count - 1);
            out.push(Math.round((startSec + frac * safeDur) * 1000) / 1000);
        }
        return out;
    }

    function cleanupOpenAEPreviewProxies() {
        try {
            for (var i = app.project.numItems; i >= 1; i--) {
                var it = app.project.item(i);
                if (it && it instanceof CompItem && safeStr(it.name).indexOf("__openae_preview_proxy__") === 0) {
                    try { it.remove(); } catch (e) {}
                }
            }
        } catch (e2) {}
    }

    function settlePendingOpenAERender() {
        var pending = $.global.__openaePendingRender;
        if (!pending) return { state: "none", error: "" };
        var handle = pending.handle;
        var ready = true;
        try {
            ready = !handle || handle._isReady === true || handle._hasException === true;
        } catch (e) {}
        if (!ready) return { state: "rendering", error: "" };

        var errMsg = "";
        try {
            if (handle && handle._hasException) {
                errMsg = safeStr(handle._exception || "After Effects could not render this frame");
            }
        } catch (e1) {}

        try {
            if (pending.bpcAdjusted && pending.originalBpc) {
                app.project.bitsPerChannel = pending.originalBpc;
            }
        } catch (e2) {}

        try {
            if (pending.proxyId) {
                var px = app.project.itemByID(pending.proxyId);
                if (px) px.remove();
            }
        } catch (e3) {}

        $.global.__openaePendingRender = null;
        return { state: "done", error: errMsg };
    }

    OpenAE.preparePreviewTarget = function (optionsJson) {
        try {
            var opts = parseOpts(optionsJson);
            var target = null;
            var temporaryFootageId = null;

            // Remember the user's active comp + playhead so previews never leave them somewhere else
            try {
                if (!$.global.__openaeViewSnapshot && app.project.activeItem && app.project.activeItem instanceof CompItem) {
                    $.global.__openaeViewSnapshot = { compId: app.project.activeItem.id, time: app.project.activeItem.time };
                }
            } catch (eSnap) {}

            if (opts.sourcePath) {
                var srcFile = new File(safeStr(opts.sourcePath));
                if (!srcFile.exists) return fail("Source file not found: " + opts.sourcePath);
                for (var fi = 1; fi <= app.project.numItems; fi++) {
                    var cand = app.project.item(fi);
                    try {
                        if (cand instanceof FootageItem && cand.file && cand.file.fsName === srcFile.fsName) {
                            target = cand;
                            break;
                        }
                    } catch (e0) {}
                }
                if (!target) {
                    app.beginSuppressDialogs();
                    try {
                        target = app.project.importFile(new ImportOptions(srcFile));
                        temporaryFootageId = target.id;
                    } finally {
                        app.endSuppressDialogs(false);
                    }
                }
                if (!target || !target.hasVideo) {
                    if (temporaryFootageId) { try { target.remove(); } catch (e1) {} }
                    return fail("File has no readable video track in After Effects.");
                }
            } else {
                target = findComp(opts.compId);
                if (!target) {
                    // Fallback to first non-proxy comp
                    for (var ci = 1; ci <= app.project.numItems; ci++) {
                        var c = app.project.item(ci);
                        if (c instanceof CompItem && safeStr(c.name).indexOf("__openae_") !== 0) {
                            target = c;
                            break;
                        }
                    }
                }
                if (!target) return fail("No active or matching composition found.");
            }

            var isComp = (target instanceof CompItem);
            var startSec = (isComp && target.workAreaDuration > 0) ? target.workAreaStart : 0;
            var durSec = (isComp && target.workAreaDuration > 0) ? target.workAreaDuration : (target.duration > 0 ? target.duration : 1);
            if (opts.range instanceof Array && opts.range.length >= 2) {
                var ra = Number(opts.range[0]);
                var rb = Number(opts.range[1]);
                if (!isNaN(ra) && !isNaN(rb)) {
                    var rLo = Math.max(0, Math.min(ra, rb));
                    var rHi = Math.min(target.duration > 0 ? target.duration : rb, Math.max(ra, rb));
                    startSec = rLo;
                    durSec = Math.max(0.04, rHi - rLo);
                }
            }
            var sampleTimes = computeSampleTimes(startSec, durSec, opts.times, opts.count);

            return ok({
                itemId: target.id,
                label: target.name,
                width: target.width || 1920,
                height: target.height || 1080,
                duration: target.duration || 0,
                frameRate: target.frameRate || 25,
                temporaryFootageId: temporaryFootageId,
                times: sampleTimes
            });
        } catch (err) {
            return fail(err);
        }
    };

    OpenAE.startFrameRender = function (optionsJson) {
        var opts = parseOpts(optionsJson);
        var settled = settlePendingOpenAERender();
        if (settled.state === "rendering") {
            return JSON.stringify({ ok: false, busy: true, error: "Previous frame render is still in progress." });
        }

        var proxy = null;
        var originalBpc = null;
        var bpcAdjusted = false;
        try {
            cleanupOpenAEPreviewProxies();
            var item = app.project.itemByID(Number(opts.itemId));
            if (!item || !(item instanceof CompItem || item instanceof FootageItem)) {
                return fail("Preview target item not found: " + opts.itemId);
            }

            var w = Math.max(16, item.width || 1920);
            var h = Math.max(16, item.height || 1080);
            var maxSize = Math.max(200, Number(opts.maxSize) || 540);
            var scale = maxSize / Math.max(w, h);
            if (scale > 1) scale = 1;
            var pw = Math.round(w * scale);
            var ph = Math.round(h * scale);
            if (pw % 2 !== 0) pw++;
            if (ph % 2 !== 0) ph++;

            var dur = item.duration > 0 ? item.duration : 1;
            var fps = item.frameRate > 0 ? item.frameRate : 25;
            proxy = app.project.items.addComp("__openae_preview_proxy__", pw, ph, item.pixelAspect || 1, dur, fps);
            var lyr = proxy.layers.add(item);
            lyr.property("ADBE Transform Group").property("ADBE Scale").setValue([scale * 100, scale * 100]);

            var t = Number(opts.time) || 0;
            if (t < 0) t = 0;
            var maxT = dur > (1 / fps) ? (dur - (1 / fps)) : dur;
            if (t > maxT) t = Math.max(0, maxT);

            var outFile = new File(safeStr(opts.outputPath));
            if (outFile.parent && !outFile.parent.exists) outFile.parent.create();
            try { if (outFile.exists) outFile.remove(); } catch (eRm) {}

            try {
                originalBpc = app.project.bitsPerChannel;
                if (originalBpc === 32) {
                    app.project.bitsPerChannel = 8;
                    bpcAdjusted = true;
                }
            } catch (eBpc) {}

            var handle = proxy.saveFrameToPng(t, outFile);
            $.global.__openaePendingRender = {
                handle: handle,
                proxyId: proxy.id,
                bpcAdjusted: bpcAdjusted,
                originalBpc: originalBpc
            };

            return ok({
                path: outFile.fsName,
                time: t,
                width: pw,
                height: ph
            });
        } catch (err) {
            if (!$.global.__openaePendingRender) {
                try { if (bpcAdjusted && originalBpc) app.project.bitsPerChannel = originalBpc; } catch (e1) {}
                try { if (proxy) proxy.remove(); } catch (e2) {}
            }
            return fail(err);
        }
    };

    OpenAE.pollFrameRender = function () {
        try {
            var st = settlePendingOpenAERender();
            return ok({ state: st.state, error: st.error });
        } catch (err) {
            return fail(err);
        }
    };

    OpenAE.cleanupPreviewTarget = function (optionsJson) {
        try {
            var opts = parseOpts(optionsJson);
            settlePendingOpenAERender();
            cleanupOpenAEPreviewProxies();
            if (opts.temporaryFootageId) {
                var it = app.project.itemByID(Number(opts.temporaryFootageId));
                if (it) it.remove();
            }
            // Restore the user's active comp + playhead if preview work disturbed them
            try {
                var snap = $.global.__openaeViewSnapshot;
                if (snap) {
                    var origComp = app.project.itemByID(snap.compId);
                    if (origComp && origComp instanceof CompItem) {
                        var curActive = app.project.activeItem;
                        if (!(curActive instanceof CompItem) || curActive.id !== origComp.id) {
                            origComp.openInViewer();
                        }
                        if (Math.abs(origComp.time - snap.time) > 0.0005) origComp.time = snap.time;
                    }
                }
            } catch (eRestore) {}
            $.global.__openaeViewSnapshot = null;
            return ok({});
        } catch (err) {
            return fail(err);
        }
    };

    // 12. Deterministic 2D reframe layer
    OpenAE.reframeLayer = function (optionsJson) {
        try {
            var opts = parseOpts(optionsJson);
            var comp = findComp(opts.compId);
            if (!comp) return fail("No active or matching composition found.");
            var layer = findLayer(comp, opts.layerId);
            if (!layer) return fail("Layer not found.");

            var srcW = layer.width || comp.width;
            var srcH = layer.height || comp.height;
            // Normalized subject center (0..1), defaults to center (0.5, 0.5)
            var subjX = (opts.subjectX !== undefined) ? Number(opts.subjectX) : 0.5;
            var subjY = (opts.subjectY !== undefined) ? Number(opts.subjectY) : 0.5;
            var zoom = Math.max(1.0, Number(opts.zoom) || 1.0);

            // Minimum cover scale so source completely fills comp
            var coverScale = Math.max(comp.width / srcW, comp.height / srcH) * zoom;
            var scaledW = srcW * coverScale;
            var scaledH = srcH * coverScale;

            // Desired position to place subject at comp center
            var targetX = comp.width / 2 - (subjX - 0.5) * scaledW;
            var targetY = comp.height / 2 - (subjY - 0.5) * scaledH;

            // Clamp so edges never show black bars
            var minX = comp.width - scaledW / 2;
            var maxX = scaledW / 2;
            var minY = comp.height - scaledH / 2;
            var maxY = scaledH / 2;
            var clampedX = Math.max(minX, Math.min(maxX, targetX));
            var clampedY = Math.max(minY, Math.min(maxY, targetY));

            var scalePct = [coverScale * 100, coverScale * 100];
            var pos = [clampedX, clampedY];

            if (opts.apply !== false) {
                app.beginUndoGroup("OpenAE Reframe Layer");
                try {
                    var t = (opts.time !== undefined) ? Number(opts.time) : null;
                    var transform = layer.property("ADBE Transform Group");
                    var posProp = transform.property("ADBE Position");
                    var scaleProp = transform.property("ADBE Scale");
                    if (t !== null) {
                        posProp.setValueAtTime(t, pos);
                        scaleProp.setValueAtTime(t, scalePct);
                    } else {
                        posProp.setValue(pos);
                        scaleProp.setValue(scalePct);
                    }
                } finally {
                    app.endUndoGroup();
                }
            }

            return ok({
                compId: comp.id,
                layerIndex: layer.index,
                applied: opts.apply !== false,
                position: pos,
                scale: scalePct
            });
        } catch (err) {
            return fail(err);
        }
    };

    // 13. Create Control Rig (Null layer with Expression Controls)
    OpenAE.createRig = function (optionsJson) {
        try {
            var opts = parseOpts(optionsJson);
            var comp = findComp(opts.compId);
            if (!comp) return fail("No active or matching composition found.");
            var rigName = safeStr(opts.name || "Control Rig");
            var controls = opts.controls || [];

            var typeMap = {
                slider: "ADBE Slider Control",
                color: "ADBE Color Control",
                checkbox: "ADBE Checkbox Control",
                point: "ADBE Point Control",
                angle: "ADBE Angle Control",
                layer: "ADBE Layer Control"
            };

            app.beginUndoGroup("OpenAE Create Control Rig");
            var targetLayer = null;
            var created = [];
            try {
                if (opts.layerId) {
                    targetLayer = findLayer(comp, opts.layerId);
                }
                if (!targetLayer) {
                    targetLayer = comp.layers.addNull();
                    targetLayer.name = rigName;
                    targetLayer.label = 10; // Purple controller label
                }
                var fx = targetLayer.property("ADBE Effect Parade");
                for (var i = 0; i < controls.length; i++) {
                    var c = controls[i];
                    var cType = safeStr(c.type || "slider").toLowerCase();
                    var matchName = typeMap[cType] || "ADBE Slider Control";
                    var ctrl = fx.addProperty(matchName);
                    ctrl.name = safeStr(c.name || ("Control " + (i + 1)));
                    if (c.value !== undefined && c.value !== null) {
                        try { ctrl.property(1).setValue(c.value); } catch (e) {}
                    }
                    created.push({ name: ctrl.name, type: cType, matchName: matchName });
                }
            } finally {
                app.endUndoGroup();
            }
            return ok({
                compId: comp.id,
                layerIndex: targetLayer.index,
                layerName: targetLayer.name,
                controls: created
            });
        } catch (err) {
            return fail(err);
        }
    };

    // 14. Apply built-in kinetic caption preset
    OpenAE.applyCaptionPreset = function (optionsJson) {
        try {
            var opts = parseOpts(optionsJson);
            var comp = findComp(opts.compId);
            if (!comp) return fail("No active or matching composition found.");
            var presetId = safeStr(opts.presetId || "caption.clean");
            var text = safeStr(opts.text || "HELLO AFTER EFFECTS");
            var startTime = Number(opts.startTime) || comp.time || 0;
            var duration = Number(opts.duration) || 3.0;
            var fontSize = Number(opts.fontSize) || Math.round(comp.height * 0.065);

            app.beginUndoGroup("OpenAE Apply Caption Preset: " + presetId);
            var layer = null;
            try {
                layer = comp.layers.addText(text);
                layer.name = "Caption - " + presetId.replace("caption.", "");
                layer.startTime = 0;
                layer.inPoint = startTime;
                layer.outPoint = startTime + duration;

                var textProp = layer.property("ADBE Text Properties").property("ADBE Text Document");
                var doc = textProp.value;
                doc.fontSize = fontSize;
                doc.justification = ParagraphJustification.CENTER_JUSTIFY;
                doc.fillColor = opts.fillColor || [1, 1, 1];
                doc.applyFill = true;

                if (presetId === "caption.neon") {
                    doc.fillColor = [0.2, 0.95, 1.0];
                    doc.applyStroke = true;
                    doc.strokeColor = [0.05, 0.3, 0.9];
                    doc.strokeWidth = 3;
                } else if (presetId === "caption.pop" || presetId === "caption.karaoke") {
                    doc.applyStroke = true;
                    doc.strokeColor = [0, 0, 0];
                    doc.strokeWidth = Math.max(3, Math.round(fontSize * 0.08));
                }
                textProp.setValue(doc);

                // Position near lower third
                var pos = layer.property("ADBE Transform Group").property("ADBE Position");
                pos.setValue([comp.width / 2, comp.height * 0.80]);

                // Add word/character animator based on preset
                var animators = layer.property("ADBE Text Properties").property("ADBE Text Animators");
                var anim = animators.addProperty("ADBE Text Animator");
                anim.name = "Preset Motion";
                var props = anim.property("ADBE Text Animator Properties");
                var sel = anim.property("ADBE Text Selectors").addProperty("ADBE Text Selector");
                var startProp = sel.property("ADBE Text Percent Start");

                if (presetId === "caption.rise" || presetId === "caption.clean") {
                    props.addProperty("ADBE Text Position 3D").setValue([0, 40, 0]);
                    props.addProperty("ADBE Text Opacity").setValue(0);
                    startProp.setValueAtTime(startTime, 0);
                    startProp.setValueAtTime(startTime + Math.min(0.8, duration * 0.4), 100);
                } else if (presetId === "caption.pop") {
                    props.addProperty("ADBE Text Scale 3D").setValue([0, 0, 100]);
                    props.addProperty("ADBE Text Opacity").setValue(0);
                    startProp.setValueAtTime(startTime, 0);
                    startProp.setValueAtTime(startTime + Math.min(0.6, duration * 0.35), 100);
                } else if (presetId === "caption.typewriter") {
                    props.addProperty("ADBE Text Opacity").setValue(0);
                    var adv = sel.property("ADBE Text Range Advanced");
                    adv.property("ADBE Text Range Smoothness").setValue(0);
                    startProp.setValueAtTime(startTime, 0);
                    startProp.setValueAtTime(startTime + Math.min(1.5, duration * 0.6), 100);
                } else if (presetId === "caption.karaoke") {
                    var fill = props.addProperty("ADBE Text Fill Color");
                    fill.setValue([1.0, 0.85, 0.1, 1.0]);
                    var endProp = sel.property("ADBE Text Percent End");
                    endProp.setValueAtTime(startTime, 0);
                    endProp.setValueAtTime(startTime + duration, 100);
                } else if (presetId === "caption.neon") {
                    props.addProperty("ADBE Text Opacity").setValue(0);
                    startProp.setValueAtTime(startTime, 0);
                    startProp.setValueAtTime(startTime + Math.min(0.6, duration * 0.3), 100);
                    try {
                        var glow = layer.property("ADBE Effect Parade").addProperty("ADBE Glo2");
                        glow.property(2).setValue(45);
                        glow.property(3).setValue(1.5);
                    } catch (e) {}
                }

                // Soft drop shadow for readability
                try {
                    var ds = layer.property("ADBE Effect Parade").addProperty("ADBE Drop Shadow");
                    ds.property(2).setValue(160);
                    ds.property(4).setValue(8);
                    ds.property(5).setValue(24);
                } catch (e) {}
            } finally {
                app.endUndoGroup();
            }

            return ok({
                compId: comp.id,
                layerIndex: layer.index,
                layerName: layer.name,
                presetId: presetId
            });
        } catch (err) {
            return fail(err);
        }
    };

    // 15. Import media file into project (and optionally add to comp)
    OpenAE.importMedia = function (optionsJson) {
        try {
            var opts = parseOpts(optionsJson);
            var filePath = safeStr(opts.filePath);
            if (!filePath) return fail("filePath is required.");
            var f = new File(filePath);
            if (!f.exists) return fail("File does not exist: " + filePath);

            app.beginUndoGroup("OpenAE Import Media");
            var item = null;
            var addedLayer = null;
            try {
                var importOpts = new ImportOptions(f);
                item = app.project.importFile(importOpts);
                if (opts.addToComp) {
                    var comp = findComp(opts.compId);
                    if (comp) {
                        addedLayer = comp.layers.add(item);
                    }
                }
            } finally {
                app.endUndoGroup();
            }
            return ok({
                itemId: item.id,
                itemName: item.name,
                width: item.width,
                height: item.height,
                duration: item.duration,
                layerIndex: addedLayer ? addedLayer.index : null
            });
        } catch (err) {
            return fail(err);
        }
    };

    // 16. List installed fonts (AE 2024+/2025+ API)
    OpenAE.listFonts = function (optionsJson) {
        try {
            var opts = parseOpts(optionsJson);
            var query = trimStr(opts.query).toLowerCase();
            var limit = Math.max(1, Math.min(200, Number(opts.limit) || 60));
            var fonts = [];
            if (app.fonts && app.fonts.allFonts) {
                var groups = app.fonts.allFonts;
                for (var i = 0; i < groups.length; i++) {
                    var family = groups[i];
                    for (var j = 0; j < family.length; j++) {
                        var fo = family[j];
                        var ps = safeStr(fo.postScriptName);
                        var fam = safeStr(fo.familyName);
                        var sty = safeStr(fo.styleName);
                        if (query && (ps + " " + fam + " " + sty).toLowerCase().indexOf(query) === -1) continue;
                        fonts.push({ postScriptName: ps, family: fam, style: sty });
                        if (fonts.length >= limit) break;
                    }
                    if (fonts.length >= limit) break;
                }
            }
            return ok({ count: fonts.length, fonts: fonts });
        } catch (err) {
            return fail(err);
        }
    };

    global.OpenAE = OpenAE;
})($.global);
