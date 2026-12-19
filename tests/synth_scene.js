// Offline Canvas composition of stills. Source coordinates are manually traced;
// neither the image generator nor its trajectory file imports a detector.
async function renderStills(truth) {
  const src = document.images[0];
  await src.decode();
  if (src.naturalWidth !== 1672 || src.naturalHeight !== 941) throw Error("unexpected source");
  const {width: W, height: H, tracks} = truth;
  function layer(w, h) {
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    ctx.imageSmoothingQuality = "high";
    return ctx;
  }
  const bg = layer(W, H);
  const fill = (color, x, y, w, h) => {
    bg.fillStyle = color;
    bg.fillRect(x, y, w, h);
  };
  function wash(x, y, w, h, colors, horizontal = false) {
    const g = bg.createLinearGradient(x, y, x + (horizontal ? w : 0), y + (horizontal ? 0 : h));
    colors.forEach((c, i) => g.addColorStop(i / (colors.length - 1), c));
    fill(g, x, y, w, h);
  }

  // Only empty regions of the artwork supply textures: upper facade and cobbles.
  bg.drawImage(src, 0, 0, 1280, 185, 0, 0, W, 185);
  const paving = layer(2560, 950);
  for (let row = 0; row < 5; row++) {
    for (let col = 0; col < 24; col++) {
      paving.save();
      paving.translate((col + col % 2) * 115, (row + row % 2) * 220);
      paving.scale(col % 2 ? -1 : 1, row % 2 ? -1 : 1);
      paving.drawImage(src, 965, 701, 115, 220, 0, 0, 115, 220);
      paving.restore();
    }
  }
  let v = 0;
  for (let y = 176; y < H; y++) {
    const scale = .6 + (y - 176) / 850, u = W / scale;
    bg.drawImage(paving.canvas, 1280 - u / 2 - y / 6, v, u, 1 / scale, 0, y, W, 1);
    v += 1 / scale;
  }
  wash(0, 180, W, H - 180, ["#f1a05444", "#ef9f4630", "#462e411a", "#121c3633"], true);
  wash(0, 178, W, 210, ["#181323e0", "#230f130c", "#151e3200"]);
  for (let i = 0; i < 11; i++) {
    const x = i * 128;
    fill("#25223477", x, 145, 1, 37);
    fill("#291a1599", x - 8, 173, 24, 16);
    wash(x - 11, 137, 22, 47, ["#ce9a66", "#876248", "#4a3833"], true);
    wash(x - 14, 132, 28, 8, ["#ebc78d", "#7c5c41"]);
    wash(x - 13, 179, 26, 8, ["#a47d5f", "#48332a"]);
    if (i < 10) {
      wash(x + 11, 151, 106, 31, ["#725744", "#483a39"]);
      wash(x + 10, 146, 108, 6, ["#e9c498", "#86614b"]);
      for (let k = 0; k < 7; k++) {
        fill("#271d1ab0", x + 17 + 14 * k, 155, 10, 21);
        fill("#f8c89855", x + 18 + 14 * k, 175, 10, 1);
      }
    }
  }
  // The virtual gate is not baked into the picture. Geometry belongs to the UI.
  const edge = bg.createRadialGradient(W / 2, H / 2, 200, W / 2, H / 2, 780);
  edge.addColorStop(0, "#13152600"); edge.addColorStop(1, "#0a102447");
  fill(edge, 0, 0, W, H);

  // [floor x, floor y, height, hand-drawn clipping path in street.png coordinates]
  const masks = {
    A: [363, 560, 111, "M356 461 Q354 449 363 449 Q371 449 369 460 L367 465 375 468 382 486 380 499 384 512 381 514 378 494 375 492 377 512 375 526 372 527 371 552 374 558 368 560 366 550 363 528 361 550 364 556 359 559 356 555 356 526 353 525 349 512 352 498 Q339 504 341 493 L347 481 351 470 357 464 Z"],
    B: [870, 678, 154, "M870 548 Q862 526 879 524 Q894 524 885 543 L881 546 887 558 887 585 899 612 894 614 892 607 891 613 900 627 887 633 882 652 879 667 890 671 890 675 869 678 869 645 854 661 859 670 855 675 841 661 842 657 860 629 858 598 855 580 859 554 Z"],
    C: [1212, 429, 104, "M1209 337 Q1206 325 1214 325 Q1222 326 1218 338 L1225 344 1231 383 1226 387 1224 377 1224 419 1227 421 1217 428 1214 419 1214 393 1205 418 1207 429 1196 427 1196 422 1199 385 1200 371 1197 380 1195 367 1201 343 Z"],
    D: [1117, 800, 178, "M1113 649 Q1103 623 1121 622 Q1140 623 1127 649 L1141 661 1147 689 1150 716 1143 721 1136 694 1136 746 1127 778 1117 783 1119 798 1110 800 1100 787 1106 773 1102 750 1099 717 1091 714 1087 682 1094 655 Z"],
    E: [502, 586, 111, "M499 492 Q492 477 503 475 Q515 476 509 492 L518 497 522 518 517 520 511 545 509 573 516 581 515 586 506 586 502 555 499 578 494 575 489 546 488 521 482 513 489 496 Z"],
    F: [993, 497, 106, "M990 407 Q985 392 995 391 Q1004 392 1002 411 L1008 418 1010 451 1007 453 1005 435 999 460 1002 470 1008 481 1004 491 1000 491 1000 482 996 479 996 496 980 496 980 492 989 489 983 467 983 451 975 448 983 425 986 413 Z"]
  };
  const scene = layer(W, H);
  function person(id, x, y) {
    const [px, py, size, path] = masks[id];
    const h = 44 + .246 * y;
    const scale = h / size;
    scene.save();
    scene.translate(x, y);
    scene.scale(scale, scale);
    // Separate contact and cast shadows; neither changes the drawn foot anchor.
    for (const [dx, dy, rx, ry, a] of [[13, 4, size * .36, size * .08, .32], [0, -1, size * .15, size * .038, .62]]) {
      scene.save();
      scene.translate(dx, dy);
      scene.rotate(-.2);
      scene.scale(rx, ry);
      const g = scene.createRadialGradient(0, 0, 0, 0, 0, 1);
      g.addColorStop(0, "rgba(12,11,21," + a + ")"); g.addColorStop(1, "rgba(12,11,21,0)");
      scene.fillStyle = g; scene.fillRect(-1, -1, 2, 2);
      scene.restore();
    }
    scene.translate(-px, -py);
    scene.clip(new Path2D(path));
    scene.drawImage(src, 0, 0);
    scene.restore();
  }
  const ids = Object.keys(tracks);
  return tracks.A.map((_, i) => {
    scene.drawImage(bg.canvas, 0, 0);
    for (const id of ids) {
      const [x, y] = tracks[id][i];
      person(id, x * W, y * H);
    }
    return scene.canvas.toDataURL("image/jpeg", .94).split(",")[1];
  });
}
