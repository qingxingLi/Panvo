// Core icons, motion engine & tile helpers
const LUCIDE={"bot":"<path d=\"M12 8V4H8\" /><rect width=\"16\" height=\"12\" x=\"4\" y=\"8\" rx=\"2\" /><path d=\"M2 14h2\" /><path d=\"M20 14h2\" /><path d=\"M15 13v2\" /><path d=\"M9 13v2\" />","sparkles":"<path d=\"M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z\" /><path d=\"M20 3v4\" /><path d=\"M22 5h-4\" />","zap":"<path d=\"M4 14a1 1 0 0 1-.78-1.63l9.9-10.2a.5.5 0 0 1 .86.46l-1.92 6.02A1 1 0 0 0 13 10h7a1 1 0 0 1 .78 1.63l-9.9 10.2a.5.5 0 0 1-.86-.46l1.92-6.02A1 1 0 0 0 11 14z\" />","languages":"<path d=\"m5 8 6 6\" /><path d=\"m4 14 6-6 2-3\" /><path d=\"M2 5h12\" /><path d=\"M7 2h1\" /><path d=\"m22 22-5-10-5 10\" /><path d=\"M14 18h6\" />","blocks":"<rect width=\"7\" height=\"7\" x=\"14\" y=\"3\" rx=\"1.5\" /><path d=\"M10 21V8a1 1 0 0 0-1-1H4a1 1 0 0 0-1 1v12a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-5a1 1 0 0 0-1-1H3\" />","tune":"<path d=\"M3 8h9\" /><circle cx=\"15\" cy=\"8\" r=\"3\" /><path d=\"M18 8h3\" /><path d=\"M3 16h3\" /><circle cx=\"9\" cy=\"16\" r=\"3\" /><path d=\"M12 16h9\" />","bell":"<path d=\"M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9\" /> <path d=\"M10.3 21a1.94 1.94 0 0 0 3.4 0\" />","app-window":"<rect x=\"2\" y=\"4\" width=\"20\" height=\"16\" rx=\"2\" /> <path d=\"M14 4v4\" /> <path d=\"M18 4v4\" /> <path d=\"M2 8h20\" />","arrow-right":"<path d=\"M5 12h14\" /> <path d=\"m12 5 7 7-7 7\" />","book-open":"<path d=\"M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z\" /> <path d=\"M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z\" />","bookmark":"<path d=\"m19 21-7-4-7 4V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16z\" />","bookmark-plus":"<path d=\"m19 21-7-4-7 4V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16z\" /> <line x1=\"12\" x2=\"12\" y1=\"7\" y2=\"13\" /> <line x1=\"15\" x2=\"9\" y1=\"10\" y2=\"10\" />","cast":"<path d=\"M2 8V6a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-6\" /> <path d=\"M2 12a9 9 0 0 1 8 8\" /> <path d=\"M2 16a5 5 0 0 1 4 4\" /> <line x1=\"2\" x2=\"2.01\" y1=\"20\" y2=\"20\" />","check":"<path d=\"M20 6 9 17l-5-5\" />","chevron-left":"<path d=\"m15 18-6-6 6-6\" />","chevron-right":"<path d=\"m9 18 6-6-6-6\" />","clipboard-check":"<rect width=\"8\" height=\"4\" x=\"8\" y=\"2\" rx=\"1\" ry=\"1\" /> <path d=\"M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2\" /> <path d=\"m9 14 2 2 4-4\" />","clock-3":"<circle cx=\"12\" cy=\"12\" r=\"10\" /> <path d=\"M12 6v6h4\" />","cloud":"<path d=\"M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z\" />","cloud-rain":"<path d=\"M4 14.899A7 7 0 1 1 15.71 8h1.79a4.5 4.5 0 0 1 2.5 8.242\" /> <path d=\"M16 14v6\" /> <path d=\"M8 14v6\" /> <path d=\"M12 16v6\" />","cloud-snow":"<path d=\"M4 14.899A7 7 0 1 1 15.71 8h1.79a4.5 4.5 0 0 1 2.5 8.242\" /> <path d=\"M8 15h.01\" /> <path d=\"M8 19h.01\" /> <path d=\"M12 17h.01\" /> <path d=\"M12 21h.01\" /> <path d=\"M16 15h.01\" /> <path d=\"M16 19h.01\" />","code-2":"<path d=\"m18 16 4-4-4-4\" /> <path d=\"m6 8-4 4 4 4\" /> <path d=\"m14.5 4-5 16\" />","copy":"<rect width=\"14\" height=\"14\" x=\"8\" y=\"8\" rx=\"2\" ry=\"2\" /> <path d=\"M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2\" />","cpu":"<rect width=\"16\" height=\"16\" x=\"4\" y=\"4\" rx=\"2\" /> <rect width=\"6\" height=\"6\" x=\"9\" y=\"9\" rx=\"1\" /> <path d=\"M15 2v2\" /> <path d=\"M15 20v2\" /> <path d=\"M2 15h2\" /> <path d=\"M2 9h2\" /> <path d=\"M20 15h2\" /> <path d=\"M20 9h2\" /> <path d=\"M9 2v2\" /> <path d=\"M9 20v2\" />","download":"<path d=\"M12 15V3\" /> <path d=\"M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4\" /> <path d=\"m7 10 5 5 5-5\" />","eye-off":"<path d=\"M10.733 5.076a10.744 10.744 0 0 1 11.205 6.575 1 1 0 0 1 0 .696 10.747 10.747 0 0 1-1.444 2.49\" /> <path d=\"M14.084 14.158a3 3 0 0 1-4.242-4.242\" /> <path d=\"M17.479 17.499a10.75 10.75 0 0 1-15.417-5.151 1 1 0 0 1 0-.696 10.75 10.75 0 0 1 4.446-5.143\" /> <path d=\"m2 2 20 20\" />","file-code":"<path d=\"M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z\" /> <path d=\"M14 2v4a2 2 0 0 0 2 2h4\" /> <path d=\"m10 13-2 2 2 2\" /> <path d=\"m14 17 2-2-2-2\" />","file-down":"<path d=\"M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z\" /> <path d=\"M14 2v5a1 1 0 0 0 1 1h5\" /> <path d=\"M12 18v-6\" /> <path d=\"m9 15 3 3 3-3\" />","file-text":"<path d=\"M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z\" /> <path d=\"M14 2v4a2 2 0 0 0 2 2h4\" /> <path d=\"M10 9H8\" /> <path d=\"M16 13H8\" /> <path d=\"M16 17H8\" />","globe":"<circle cx=\"12\" cy=\"12\" r=\"10\" /> <path d=\"M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20\" /> <path d=\"M2 12h20\" />","history":"<path d=\"M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8\" /> <path d=\"M3 3v5h5\" /> <path d=\"M12 7v5l4 2\" />","image":"<rect width=\"18\" height=\"18\" x=\"3\" y=\"3\" rx=\"2\" ry=\"2\" /> <circle cx=\"9\" cy=\"9\" r=\"2\" /> <path d=\"m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21\" />","info":"<circle cx=\"12\" cy=\"12\" r=\"10\" /> <path d=\"M12 16v-4\" /> <path d=\"M12 8h.01\" />","layout-grid":"<rect width=\"7\" height=\"7\" x=\"3\" y=\"3\" rx=\"1\" /> <rect width=\"7\" height=\"7\" x=\"14\" y=\"3\" rx=\"1\" /> <rect width=\"7\" height=\"7\" x=\"14\" y=\"14\" rx=\"1\" /> <rect width=\"7\" height=\"7\" x=\"3\" y=\"14\" rx=\"1\" />","layout-panel-left":"<rect width=\"7\" height=\"18\" x=\"3\" y=\"3\" rx=\"1\" /> <rect width=\"7\" height=\"7\" x=\"14\" y=\"3\" rx=\"1\" /> <rect width=\"7\" height=\"7\" x=\"14\" y=\"14\" rx=\"1\" />","layers":"<polygon points=\"12 2 2 7 12 12 22 7 12 2\" /> <polyline points=\"2 17 12 22 22 17\" /> <polyline points=\"2 12 12 17 22 12\" />","lock":"<rect width=\"18\" height=\"11\" x=\"3\" y=\"11\" rx=\"2\" ry=\"2\" /> <path d=\"M7 11V7a5 5 0 0 1 10 0v4\" />","unlock":"<rect width=\"18\" height=\"11\" x=\"3\" y=\"11\" rx=\"2\" ry=\"2\" /> <path d=\"M7 11V7a5 5 0 0 1 9.9-1\" />","upload":"<path d=\"M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4\" /> <polyline points=\"17 8 12 3 7 8\" /> <line x1=\"12\" x2=\"12\" y1=\"3\" y2=\"15\" />","folder-plus":"<path d=\"M12 10v6\" /> <path d=\"M9 13h6\" /> <path d=\"M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z\" />","pencil":"<path d=\"M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z\" /> <path d=\"m15 5 4 4\" />","maximize":"<path d=\"M8 3H5a2 2 0 0 0-2 2v3\" /> <path d=\"M21 8V5a2 2 0 0 0-2-2h-3\" /> <path d=\"M3 16v3a2 2 0 0 0 2 2h3\" /> <path d=\"M16 21h3a2 2 0 0 0 2-2v-3\" />","maximize-2":"<path d=\"M15 3h6v6\" /> <path d=\"m21 3-7 7\" /> <path d=\"m3 21 7-7\" /> <path d=\"M9 21H3v-6\" />","minus":"<path d=\"M5 12h14\" />","monitor":"<rect width=\"20\" height=\"14\" x=\"2\" y=\"3\" rx=\"2\" /> <line x1=\"8\" x2=\"16\" y1=\"21\" y2=\"21\" /> <line x1=\"12\" x2=\"12\" y1=\"17\" y2=\"21\" />","moon":"<path d=\"M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z\" />","move":"<path d=\"M12 2v20\" /> <path d=\"m15 19-3 3-3-3\" /> <path d=\"m19 9 3 3-3 3\" /> <path d=\"M2 12h20\" /> <path d=\"m5 9-3 3 3 3\" /> <path d=\"m9 5 3-3 3 3\" />","music":"<path d=\"M9 18V5l12-2v13\" /> <circle cx=\"6\" cy=\"18\" r=\"3\" /> <circle cx=\"18\" cy=\"16\" r=\"3\" />","palette":"<path d=\"M12 22a1 1 0 0 1 0-20 10 9 0 0 1 10 9 5 5 0 0 1-5 5h-2.25a1.75 1.75 0 0 0-1.4 2.8l.3.4a1.75 1.75 0 0 1-1.4 2.8z\" /> <circle cx=\"13.5\" cy=\"6.5\" r=\".5\" fill=\"currentColor\" /> <circle cx=\"17.5\" cy=\"10.5\" r=\".5\" fill=\"currentColor\" /> <circle cx=\"6.5\" cy=\"12.5\" r=\".5\" fill=\"currentColor\" /> <circle cx=\"8.5\" cy=\"7.5\" r=\".5\" fill=\"currentColor\" />","pause":"<rect x=\"14\" y=\"4\" width=\"4\" height=\"16\" rx=\"1\" /> <rect x=\"6\" y=\"4\" width=\"4\" height=\"16\" rx=\"1\" />","pin":"<path d=\"M12 17v5\" /> <path d=\"M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z\" />","play":"<polygon points=\"6 3 20 12 6 21 6 3\" />","play-circle":"<circle cx=\"12\" cy=\"12\" r=\"10\" /> <polygon points=\"10 8 16 12 10 16 10 8\" />","plus":"<path d=\"M5 12h14\" /> <path d=\"M12 5v14\" />","printer":"<path d=\"M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2\" /> <path d=\"M6 9V3a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v6\" /> <rect x=\"6\" y=\"14\" width=\"12\" height=\"8\" rx=\"1\" />","puzzle":"<path d=\"M15.39 4.39a1 1 0 0 0 1.68-.474 2.5 2.5 0 1 1 3.014 3.015 1 1 0 0 0-.474 1.68l1.683 1.682a2.414 2.414 0 0 1 0 3.414L19.61 15.39a1 1 0 0 1-1.68-.474 2.5 2.5 0 1 0-3.014 3.015 1 1 0 0 1 .474 1.68l-1.683 1.682a2.414 2.414 0 0 1-3.414 0L8.61 19.61a1 1 0 0 0-1.68.474 2.5 2.5 0 1 1-3.014-3.015 1 1 0 0 0 .474-1.68l-1.683-1.682a2.414 2.414 0 0 1 0-3.414L4.39 8.61a1 1 0 0 1 1.68.474 2.5 2.5 0 1 0 3.014-3.015 1 1 0 0 1-.474-1.68l1.683-1.682a2.414 2.414 0 0 1 3.414 0z\" />","rotate-ccw":"<path d=\"M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8\" /> <path d=\"M3 3v5h5\" />","rotate-cw":"<path d=\"M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8\" /> <path d=\"M21 3v5h-5\" />","search":"<path d=\"m21 21-4.34-4.34\" /> <circle cx=\"11\" cy=\"11\" r=\"8\" />","settings":"<path d=\"M9.671 4.136a2.34 2.34 0 0 1 4.659 0 2.34 2.34 0 0 0 3.319 1.915 2.34 2.34 0 0 1 2.33 4.033 2.34 2.34 0 0 0 0 3.831 2.34 2.34 0 0 1-2.33 4.033 2.34 2.34 0 0 0-3.319 1.915 2.34 2.34 0 0 1-4.659 0 2.34 2.34 0 0 0-3.32-1.915 2.34 2.34 0 0 1-2.33-4.033 2.34 2.34 0 0 0 0-3.831A2.34 2.34 0 0 1 6.35 6.051a2.34 2.34 0 0 0 3.319-1.915\" /> <circle cx=\"12\" cy=\"12\" r=\"3\" />","share-2":"<circle cx=\"18\" cy=\"5\" r=\"3\" /> <circle cx=\"6\" cy=\"12\" r=\"3\" /> <circle cx=\"18\" cy=\"19\" r=\"3\" /> <line x1=\"8.59\" x2=\"15.42\" y1=\"13.51\" y2=\"17.49\" /> <line x1=\"15.41\" x2=\"8.59\" y1=\"6.51\" y2=\"10.49\" />","shield":"<path d=\"M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z\" />","skip-back":"<polygon points=\"19 20 9 12 19 4 19 20\" /> <line x1=\"5\" x2=\"5\" y1=\"19\" y2=\"5\" />","skip-forward":"<polygon points=\"5 4 15 12 5 20 5 4\" /> <line x1=\"19\" x2=\"19\" y1=\"5\" y2=\"19\" />","sliders-horizontal":"<line x1=\"21\" x2=\"14\" y1=\"4\" y2=\"4\" /> <line x1=\"10\" x2=\"3\" y1=\"4\" y2=\"4\" /> <line x1=\"21\" x2=\"12\" y1=\"12\" y2=\"12\" /> <line x1=\"8\" x2=\"3\" y1=\"12\" y2=\"12\" /> <line x1=\"21\" x2=\"16\" y1=\"20\" y2=\"20\" /> <line x1=\"12\" x2=\"3\" y1=\"20\" y2=\"20\" /> <line x1=\"14\" x2=\"12\" y1=\"2\" y2=\"6\" /> <line x1=\"8\" x2=\"10\" y1=\"10\" y2=\"14\" /> <line x1=\"16\" x2=\"14\" y1=\"18\" y2=\"22\" />","smartphone":"<rect width=\"14\" height=\"20\" x=\"5\" y=\"2\" rx=\"2\" ry=\"2\" /> <path d=\"M12 18h.01\" />","star":"<path d=\"M11.525 2.295a.53.53 0 0 1 .95 0l2.31 4.679a2.12 2.12 0 0 0 1.595 1.16l5.166.756a.53.53 0 0 1 .294.904l-3.736 3.638a2.12 2.12 0 0 0-.611 1.878l.882 5.14a.53.53 0 0 1-.771.56l-4.618-2.428a2.12 2.12 0 0 0-1.973 0L6.396 21.01a.53.53 0 0 1-.77-.56l.881-5.139a2.12 2.12 0 0 0-.611-1.879L2.16 9.795a.53.53 0 0 1 .294-.906l5.165-.755a2.12 2.12 0 0 0 1.597-1.16z\" />","sticky-note":"<path d=\"M16 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V8Z\" /> <path d=\"M15 3v4a2 2 0 0 0 2 2h4\" />","store":"<path d=\"M15 21v-5a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v5\" /> <path d=\"M17.774 10.31a1.12 1.12 0 0 0-1.549 0 2.5 2.5 0 0 1-3.451 0 1.12 1.12 0 0 0-1.548 0 2.5 2.5 0 0 1-3.452 0 1.12 1.12 0 0 0-1.549 0 2.5 2.5 0 0 1-3.77-3.248l2.889-4.184A2 2 0 0 1 7 2h10a2 2 0 0 1 1.653.873l2.895 4.192a2.5 2.5 0 0 1-3.774 3.244\" /> <path d=\"M4 10.95V19a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8.05\" />","sun":"<circle cx=\"12\" cy=\"12\" r=\"4\" /> <path d=\"M12 2v2\" /> <path d=\"M12 20v2\" /> <path d=\"m4.93 4.93 1.41 1.41\" /> <path d=\"m17.66 17.66 1.41 1.41\" /> <path d=\"M2 12h2\" /> <path d=\"M20 12h2\" /> <path d=\"m6.34 17.66-1.41 1.41\" /> <path d=\"m19.07 4.93-1.41 1.41\" />","timer":"<line x1=\"10\" x2=\"14\" y1=\"2\" y2=\"2\" /> <line x1=\"12\" x2=\"15\" y1=\"14\" y2=\"11\" /> <circle cx=\"12\" cy=\"14\" r=\"8\" />","trash-2":"<path d=\"M10 11v6\" /> <path d=\"M14 11v6\" /> <path d=\"M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6\" /> <path d=\"M3 6h18\" /> <path d=\"M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2\" />","volume-2":"<path d=\"M11 4.702a.705.705 0 0 0-1.203-.498L6.413 7.587A1.4 1.4 0 0 1 5.416 8H3a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2.416a1.4 1.4 0 0 1 .997.413l3.383 3.384A.705.705 0 0 0 11 19.298z\" /> <path d=\"M16 9a5 5 0 0 1 0 6\" /> <path d=\"M19.364 18.364a9 9 0 0 0 0-12.728\" />","volume-x":"<path d=\"M11 4.702a.705.705 0 0 0-1.203-.498L6.413 7.587A1.4 1.4 0 0 1 5.416 8H3a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2.416a1.4 1.4 0 0 1 .997.413l3.383 3.384A.705.705 0 0 0 11 19.298z\" /> <line x1=\"22\" x2=\"16\" y1=\"9\" y2=\"15\" /> <line x1=\"16\" x2=\"22\" y1=\"9\" y2=\"15\" />","x":"<path d=\"M18 6 6 18\" /> <path d=\"m6 6 12 12\" />","zoom-in":"<circle cx=\"11\" cy=\"11\" r=\"8\" /> <line x1=\"21\" x2=\"16.65\" y1=\"21\" y2=\"16.65\" /> <line x1=\"11\" x2=\"11\" y1=\"8\" y2=\"14\" /> <line x1=\"8\" x2=\"14\" y1=\"11\" y2=\"11\" />","user":"<path d=\"M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2\" /> <circle cx=\"12\" cy=\"7\" r=\"4\" />","users":"<path d=\"M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2\" /> <circle cx=\"9\" cy=\"7\" r=\"4\" /> <path d=\"M22 21v-2a4 4 0 0 0-3-3.87\" /> <path d=\"M16 3.13a4 4 0 0 1 0 7.75\" />","folder-open":"<path d=\"m6 14 1.5-2.9A2 2 0 0 1 9.24 10H20a2 2 0 0 1 1.94 2.5l-1.54 6a2 2 0 0 1-1.95 1.5H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H18a2 2 0 0 1 2 2v2\" />","external-link":"<path d=\"M15 3h6v6\" /> <path d=\"M10 14 21 3\" /> <path d=\"M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6\" />","check-circle-2":"<circle cx=\"12\" cy=\"12\" r=\"10\" /> <path d=\"m9 12 2 2 4-4\" />","pause-circle":"<circle cx=\"12\" cy=\"12\" r=\"10\" /> <line x1=\"10\" x2=\"10\" y1=\"15\" y2=\"9\" /> <line x1=\"14\" x2=\"14\" y1=\"15\" y2=\"9\" />","alert-circle":"<circle cx=\"12\" cy=\"12\" r=\"10\" /> <line x1=\"12\" x2=\"12\" y1=\"8\" y2=\"12\" /> <line x1=\"12\" x2=\"12.01\" y1=\"16\" y2=\"16\" />","package":"<path d=\"M11 21.73a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73z\" /><path d=\"M12 22V12\" /><path d=\"m3.3 7 7.703 4.734a2 2 0 0 0 1.994 0L20.7 7\" /><path d=\"m7.5 4.27 9 5.15\" />","archive":"<rect width=\"20\" height=\"5\" x=\"2\" y=\"3\" rx=\"1\" /><path d=\"M4 8v11a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8\" /><path d=\"M10 12h4\" />","file":"<path d=\"M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z\" /><path d=\"M14 2v4a2 2 0 0 0 2 2h4\" />","file-archive":"<path d=\"M10 12v-1\" /><path d=\"M10 18v-2\" /><path d=\"M10 7V6\" /><path d=\"M14 2v4a2 2 0 0 0 2 2h4\" /><path d=\"M15.5 22H18a2 2 0 0 0 2-2V7l-5-5H6a2 2 0 0 0-2 2v16a2 2 0 0 0 .274 1.01\" /><circle cx=\"10\" cy=\"20\" r=\"2\" />","more-horizontal":"<circle cx=\"12\" cy=\"12\" r=\"1\" /><circle cx=\"19\" cy=\"12\" r=\"1\" /><circle cx=\"5\" cy=\"12\" r=\"1\" />"};
const svg=(n,s=18)=>`<svg viewBox="0 0 24 24" width="${s}" height="${s}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${LUCIDE[n]||''}</svg>`;
const $=s=>document.querySelector(s);
let store=null, winState=[], focusedId=null, storeData=null, storeCat='全部', zTop=25, zPinTop=150, zAiPipTop=10, cascade=0; // i18n-ignore
const closedTabStack=[];
const windows=new Map(); // key -> {el, kind:'web'|'dom', id?, minimized, maxed, prev, thumb}

const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function attachImeGuard(el){let composing=false,lastCompEnd=0;if(el&&typeof el.addEventListener==='function'){el.addEventListener('compositionstart',()=>{composing=true});el.addEventListener('compositionend',()=>{composing=false;lastCompEnd=Date.now()});}return e=>Boolean(e?.isComposing||e?.keyCode===229||composing||(Date.now()-lastCompEnd<500));}
const SYS_TILE={
 'layout-grid':`<img class="ready" src="icons/sys/launchpad.png" alt="Launchpad" draggable="false">`,
 'store':`<img class="ready" src="icons/sys/store.png" alt="Web Store" draggable="false">`,
 'history':`<img class="ready" src="icons/sys/history.png" alt="History" draggable="false">`,
 'download':`<img class="ready" src="icons/sys/downloads.png" alt="Downloads" draggable="false">`,
 'settings':`<img class="ready" src="icons/sys/settings.png" alt="Settings" draggable="false">`,
 'trash-2':`<img class="ready" src="icons/sys/trash.png" alt="Trash" draggable="false">`,
 'layout-panel-left':`<img class="ready" src="icons/sys/widgets.png" alt="Widgets" draggable="false">`,
 'app-window':`<img class="ready app-ic-light" src="app-icon-light.png" alt="Panvo" draggable="false"><img class="ready app-ic-dark" src="app-icon-dark.png" alt="Panvo" draggable="false">`,
};
const LETTER_MESH=[
 ['linear-gradient(155deg,rgba(244,248,255,.90) 0%,rgba(224,237,255,.80) 100%)','rgba(96,165,250,.32)','rgba(56,189,248,.24)','#1d4ed8'],   // 晴空蓝玻璃
 ['linear-gradient(155deg,rgba(240,253,252,.90) 0%,rgba(214,246,243,.80) 100%)','rgba(45,212,191,.30)','rgba(56,189,248,.22)','#0f766e'],   // 极光青玻璃
 ['linear-gradient(155deg,rgba(248,244,255,.90) 0%,rgba(235,224,255,.80) 100%)','rgba(167,139,250,.30)','rgba(244,114,182,.22)','#6d28d9'], // 薰衣草玻璃
 ['linear-gradient(155deg,rgba(240,253,247,.90) 0%,rgba(214,247,231,.80) 100%)','rgba(52,211,153,.30)','rgba(56,189,248,.20)','#047857'],   // 薄荷翠玻璃
 ['linear-gradient(155deg,rgba(255,248,240,.90) 0%,rgba(255,232,210,.80) 100%)','rgba(251,146,60,.30)','rgba(251,113,133,.20)','#c2410c'],  // 暖杏桃玻璃
 ['linear-gradient(155deg,rgba(248,250,253,.90) 0%,rgba(232,237,245,.80) 100%)','rgba(148,163,184,.28)','rgba(129,140,248,.20)','#334155'], // 银霜云母玻璃
 ['linear-gradient(155deg,rgba(255,243,247,.90) 0%,rgba(255,223,234,.80) 100%)','rgba(251,113,133,.30)','rgba(192,132,252,.20)','#be123c'], // 樱花粉玻璃
 ['linear-gradient(155deg,rgba(243,246,255,.90) 0%,rgba(224,232,255,.80) 100%)','rgba(129,140,248,.32)','rgba(96,165,250,.22)','#3730a3'],  // 冰川靛玻璃
];
function tileHTML(title,url,icon,extraClass=''){
  if(icon&&SYS_TILE[icon]){
    return `<div class="tile sys ${extraClass}">${SYS_TILE[icon]}</div>`;
  }
  if(icon)return `<div class="tile ${extraClass}">${svg(icon,'52%')}</div>`;
  let h=0;for(const c of String(title))h=(h*31+c.codePointAt(0))>>>0;
  const[base,glowA,glowB,ink]=LETTER_MESH[h%LETTER_MESH.length];
  return `<div class="tile monogram ${extraClass}" style="background:${base};--mg-a:${glowA};--mg-b:${glowB};--mg-ink:${ink}" ${url?`data-icon-url="${esc(url)}"`:''}><span class="letter">${esc([...String(title)][0]||'?')}</span></div>`;
}
const iconCache=new Map(); // url -> Promise<result|null>
const iconResolved=new Map(); // url -> result|null（同步命中缓存，零首帧闪烁）
function applyIconToTile(tile,r,instant=false){
  if(!r||!tile)return;
  const surf=r.surface||(r.mode==='cover'?'full':'light');
  tile.classList.remove('surf-light','surf-tinted','surf-dark','surf-full');
  tile.classList.add('surf-'+surf);
  if(r.hue!==null&&r.hue!==undefined)tile.style.setProperty('--ih',r.hue);
  if(typeof r.pad==='number')tile.style.setProperty('--icon-pad',r.pad+'%');
  if(surf==='full'&&r.bg)tile.style.background=r.bg;
  tile.querySelectorAll('img').forEach(x=>x.remove());
  const img=document.createElement('img');
  img.className=r.mode==='cover'?'cover':'contain';img.alt='';img.draggable=false;
  const markReady=()=>{tile.classList.add('hasimg');img.classList.add('ready')};
  img.onload=()=>{if(instant)markReady();else{tile.classList.add('hasimg');requestAnimationFrame(()=>img.classList.add('ready'))}};
  img.onerror=()=>{img.remove();tile.classList.remove('surf-light','surf-tinted','surf-dark','surf-full')};
  img.src=r.src;tile.appendChild(img);
  if(img.complete&&img.naturalWidth>0)markReady();
}
function hydrateIcons(root){
  (root||document).querySelectorAll('.tile[data-icon-url]:not([data-icon-done])').forEach(tile=>{
    tile.dataset.iconDone='1';
    const url=tile.dataset.iconUrl;
    if(iconResolved.has(url)){applyIconToTile(tile,iconResolved.get(url),true);return}
    if(!iconCache.has(url))iconCache.set(url,api.resolveIcon(url).then(r=>{iconResolved.set(url,r);return r}).catch(()=>null));
    iconCache.get(url).then(r=>applyIconToTile(tile,r,false));
  });
}
api.onIconUpdated?.(host=>{
  if(!host)return;
  const matchKey=u=>{
    try{
      const pu=new URL(u),h=pu.hostname.toLowerCase(),p=pu.port;
      const k=(p&&!((pu.protocol==='http:'&&p==='80')||(pu.protocol==='https:'&&p==='443')))?`${h}:${p}`:h;
      return k===host||(!host.includes(':')&&(h===host||siteKeyOf(u)===host));
    }catch{return false}
  };
  for(const k of [...iconCache.keys()]){
    if(matchKey(k)){iconCache.delete(k);iconResolved.delete(k)}
  }
  document.querySelectorAll('.tile[data-icon-url]').forEach(tile=>{
    if(matchKey(tile.dataset.iconUrl))delete tile.dataset.iconDone;
  });
  hydrateIcons(document);
});
function toast(m){api?.showToast?.({text:String(m??''),dark:document.body.classList.contains('dark')})}
async function save(){window._bmCacheVer=(window._bmCacheVer||0)+1;await api.setStore({bookmarks:store.bookmarks,settings:store.settings,dockPins:store.dockPins,trash:store.trash,widgets:store.widgets,todos:store.todos,gridLayout:store.gridLayout,desktopFolders:store.desktopFolders,workspaceGroups:store.workspaceGroups,searchHistory:store.searchHistory,profiles:store.profiles})}

// ---- Shared lazy-module state & on-demand script loader ----
var bingWall=null,wallSlot=0,setTab='general',setSubPage='',histAppTab='timeline';
const SYSTEM={
  settings:{get title(){return t('system.titles.settings');},icon:'settings',w:880,h:600},
  store:{get title(){return t('system.titles.store');},icon:'store',w:980,h:650},
  widgets:{get title(){return t('system.titles.widgets');},icon:'layout-panel-left',w:940,h:620},
  history:{get title(){return t('system.titles.history');},icon:'history',w:760,h:560},
  downloads:{get title(){return t('system.titles.downloads');},icon:'download',w:700,h:520},
  trash:{get title(){return t('system.titles.trash');},icon:'trash-2',w:720,h:540},
};
const _lazyScriptPromises=new Map();
function loadScriptOnce(src){
  if(_lazyScriptPromises.has(src))return _lazyScriptPromises.get(src);
  const p=new Promise((resolve,reject)=>{
    const el=document.createElement('script');
    el.src=src;
    el.async=false;
    el.onload=()=>resolve();
    el.onerror=()=>{_lazyScriptPromises.delete(src);reject(new Error('Failed to load '+src))};
    document.body.appendChild(el);
  });
  _lazyScriptPromises.set(src,p);
  return p;
}
const LAZY_GROUPS={
  settings:[
    'renderer/settings-muse.js',
    'renderer/settings-ext.js',
    'renderer/settings-view.js',
    'renderer/settings-actions.js',
    'renderer/ai-agent-components.js',
    'renderer/ai-agent-voice.js',
    'renderer/ai-agent-settings.js',
  ],
  launchpad:['renderer/launchpad.js'],
  histdl:['renderer/history-downloads.js'],
};
const _lazyGroupLoaded=new Set();
const _lazyGroupPromises=new Map();
function ensureLazyGroup(name){
  if(_lazyGroupLoaded.has(name))return Promise.resolve();
  if(_lazyGroupPromises.has(name))return _lazyGroupPromises.get(name);
  const list=LAZY_GROUPS[name];
  if(!list||!list.length)return Promise.resolve();
  const p=(async()=>{
    for(const src of list)await loadScriptOnce(src);
    _lazyGroupLoaded.add(name);
  })().catch(err=>{
    _lazyGroupPromises.delete(name);
    throw err;
  });
  _lazyGroupPromises.set(name,p);
  return p;
}
function openSystem(id,fromEl){
  const groups=['settings'];
  if(id==='store')groups.push('launchpad');
  else if(id==='history'||id==='downloads')groups.push('histdl');
  if(groups.every(g=>_lazyGroupLoaded.has(g))&&typeof window._openSystemImpl==='function'){
    return window._openSystemImpl(id,fromEl);
  }
  return Promise.all(groups.map(ensureLazyGroup)).then(()=>{
    if(typeof window._openSystemImpl==='function')return window._openSystemImpl(id,fromEl);
  }).catch(err=>console.error('[lazy] openSystem failed:',id,err));
}
function fillSystem(id,skipSync=false){
  if(typeof window._fillSystemImpl==='function')return window._fillSystemImpl(id,skipSync);
}
function showOverlay(id){
  if(typeof window._showOverlayImpl==='function')return window._showOverlayImpl(id);
  if(id==='launchpad'){
    return ensureLazyGroup('launchpad').then(()=>{
      if(typeof window._showOverlayImpl==='function')window._showOverlayImpl('launchpad');
    }).catch(err=>console.error('[lazy] showOverlay failed:',err));
  }
  document.querySelectorAll('.overlay.open').forEach(o=>{
    o.classList.remove('show','closing','open');
  });
}
function openCatModal(title,initialVal,cb){
  if(typeof window._openCatModalImpl==='function')return window._openCatModalImpl(title,initialVal,cb);
  return ensureLazyGroup('launchpad').then(()=>{
    if(typeof window._openCatModalImpl==='function')window._openCatModalImpl(title,initialVal,cb);
  }).catch(err=>console.error('[lazy] openCatModal failed:',err));
}
