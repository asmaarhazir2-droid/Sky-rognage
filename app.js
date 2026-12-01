const MAX_IMAGE_EDGE = 2200;
const CARD_DETECTION_MAX_EDGE = 640;
const MIN_IMAGE_ZOOM = 1;
const MAX_IMAGE_ZOOM = 3;
const IMAGE_ZOOM_STEP = 0.1;
const PDF_PAGE_WIDTH = 595.28;
const PDF_PAGE_HEIGHT = 841.89;
const DATABASE_NAME = 'rogner-projects';
const DATABASE_VERSION = 1;
const STORE_NAME = 'projects';
const FIREBASE_CONFIG = {
  apiKey: 'AIzaSyDfbK3jkv9syxzlEnrDeIwFXSeqDD6_TfI',
  authDomain: 'cip-2b707.firebaseapp.com',
  projectId: 'cip-2b707',
  storageBucket: 'cip-2b707.firebasestorage.app',
  messagingSenderId: '241675243501',
  appId: '1:241675243501:web:60c2a6b09faf14424f21e4',
};
const MAX_STORED_IMAGE_SIZE = 20 * 1024 * 1024;

const state = {
  images: [],
  layout: 4,
  orientation: 'portrait',
  currentPage: 0,
  croppingImageId: null,
  cropRect: { x: 0, y: 0, width: 1, height: 1 },
  cropSuggestedRect: { x: 0, y: 0, width: 1, height: 1 },
  dragStart: null,
  toastTimeout: null,
};

const elements = {
  imageInput: document.querySelector('#imageInput'),
  uploadZone: document.querySelector('#uploadZone'),
  imageList: document.querySelector('#imageList'),
  imageCount: document.querySelector('#imageCount'),
  clearImages: document.querySelector('#clearImages'),
  layoutSelect: document.querySelector('#layoutSelect'),
  paper: document.querySelector('#paper'),
  paperGrid: document.querySelector('#paperGrid'),
  previewEmpty: document.querySelector('#previewEmpty'),
  pageCount: document.querySelector('#pageCount'),
  previousPage: document.querySelector('#previousPage'),
  nextPage: document.querySelector('#nextPage'),
  paperOrientation: document.querySelector('#paperOrientation'),
  saveProject: document.querySelector('#saveProject'),
  exportPdf: document.querySelector('#exportPdf'),
  saveStatus: document.querySelector('#saveStatus'),
  cropDialog: document.querySelector('#cropDialog'),
  cropStage: document.querySelector('#cropStage'),
  cropImage: document.querySelector('#cropImage'),
  cropSelection: document.querySelector('#cropSelection'),
  resetCrop: document.querySelector('#resetCrop'),
  saveDialog: document.querySelector('#saveDialog'),
  saveForm: document.querySelector('#saveForm'),
  projectName: document.querySelector('#projectName'),
  projectsDialog: document.querySelector('#projectsDialog'),
  projectsList: document.querySelector('#projectsList'),
  toast: document.querySelector('#toast'),
};

let databasePromise;
let firebaseServices;
let firebaseInitializationError;
let firebaseUserPromise;

try {
  if (window.location.protocol === 'file:') {
    throw new Error('Firebase exige une adresse web ou localhost ; le fichier ouvert directement fonctionne uniquement en local.');
  }
  if (!window.firebase?.apps) throw new Error('Les services Firebase ne sont pas chargés. Vérifiez votre connexion internet.');
  const firebaseApp = window.firebase.apps.length
    ? window.firebase.app()
    : window.firebase.initializeApp(FIREBASE_CONFIG);
  firebaseServices = {
    auth: firebaseApp.auth(),
    firestore: firebaseApp.firestore(),
    storage: firebaseApp.storage(),
  };
} catch (error) {
  firebaseInitializationError = error;
  elements.saveStatus.textContent = window.location.protocol === 'file:'
    ? 'Mode local — Firebase nécessite une adresse web'
    : 'Firebase indisponible';
}

function getFirebaseUser() {
  if (firebaseInitializationError) return Promise.reject(firebaseInitializationError);
  if (!firebaseServices) return Promise.reject(new Error('Firebase n’est pas initialisé.'));
  if (!firebaseUserPromise) {
    firebaseUserPromise = firebaseServices.auth.signInAnonymously()
      .then((credential) => credential.user)
      .catch((error) => {
        firebaseInitializationError = error;
        elements.saveStatus.textContent = 'Connexion Firebase impossible';
        throw error;
      });
  }
  return firebaseUserPromise;
}

function getFirebaseErrorMessage(error) {
  if (window.location.protocol === 'file:') {
    return 'Firebase ne fonctionne pas depuis un fichier ouvert directement. Utilisez le site hébergé ou localhost.';
  }
  switch (error.code) {
    case 'auth/configuration-not-found':
      return 'Initialisez Authentication dans Firebase, puis activez le fournisseur anonyme.';
    case 'auth/operation-not-allowed':
      return 'Activez la connexion anonyme dans Firebase > Authentication > Sign-in method.';
    case 'auth/unauthorized-domain':
      return 'Ajoutez le domaine de ce site dans Firebase > Authentication > Authorized domains.';
    case 'permission-denied':
    case 'storage/unauthorized':
      return 'Les règles Firebase ne permettent pas cette action. Déployez firestore.rules et storage.rules.';
    case 'storage/no-default-bucket':
      return 'Créez ou activez le bucket dans Firebase > Storage.';
    default:
      return error.message || 'Impossible de contacter Firebase.';
  }
}

function openDatabase() {
  if (!databasePromise) {
    databasePromise = new Promise((resolve, reject) => {
      const request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION);
      request.addEventListener('upgradeneeded', () => {
        const database = request.result;
        if (!database.objectStoreNames.contains(STORE_NAME)) {
          database.createObjectStore(STORE_NAME, { keyPath: 'id' });
        }
      });
      request.addEventListener('success', () => resolve(request.result), { once: true });
      request.addEventListener('error', () => reject(request.error), { once: true });
      request.addEventListener('blocked', () => reject(new Error('La base de données est bloquée par un autre onglet.')), { once: true });
    });
  }
  return databasePromise;
}

function getImagePixels(image, maxEdge, includePixels = true) {
  const scale = Math.min(1, maxEdge / Math.max(image.naturalWidth, image.naturalHeight));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
  const context = canvas.getContext('2d', { willReadFrequently: includePixels });
  if (!context) throw new Error('Impossible d’analyser cette image.');
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  return {
    canvas,
    pixels: includePixels ? context.getImageData(0, 0, canvas.width, canvas.height) : null,
    scale,
  };
}

function findCardLines(edges, width, height, gradients) {
  const thetaCount = 180;
  const rhoCount = Math.ceil(Math.hypot(width, height) * 2) + 1;
  const rhoOffset = Math.ceil(Math.hypot(width, height));
  const accumulator = new Uint16Array(thetaCount * rhoCount);
  const cosTable = new Float32Array(thetaCount);
  const sinTable = new Float32Array(thetaCount);
  for (let theta = 0; theta < thetaCount; theta += 1) {
    const angle = theta * Math.PI / thetaCount;
    cosTable[theta] = Math.cos(angle);
    sinTable[theta] = Math.sin(angle);
  }

  for (const point of edges) {
    const angle = Math.atan2(gradients[point.y * width + point.x].gy, gradients[point.y * width + point.x].gx);
    let theta = Math.round(((angle + Math.PI) % Math.PI) * thetaCount / Math.PI) % thetaCount;
    for (let delta = -3; delta <= 3; delta += 1) {
      const currentTheta = (theta + delta + thetaCount) % thetaCount;
      const rho = Math.round(point.x * cosTable[currentTheta] + point.y * sinTable[currentTheta]) + rhoOffset;
      for (let rhoDelta = -1; rhoDelta <= 1; rhoDelta += 1) {
        const index = currentTheta * rhoCount + rho + rhoDelta;
        if (rho + rhoDelta >= 0 && rho + rhoDelta < rhoCount && accumulator[index] < 65535) {
          accumulator[index] += 1;
        }
      }
    }
  }

  const lines = [];
  const minimumVotes = Math.max(12, Math.round(Math.min(width, height) * 0.16));
  for (let found = 0; found < 48; found += 1) {
    let bestIndex = -1;
    let bestVotes = minimumVotes;
    for (let theta = 0; theta < thetaCount; theta += 1) {
      const thetaStart = Math.max(0, theta - 3);
      const thetaEnd = Math.min(thetaCount - 1, theta + 3);
      for (let rho = rhoOffset - Math.max(width, height); rho <= rhoOffset + Math.max(width, height); rho += 1) {
        const votes = accumulator[theta * rhoCount + rho];
        if (votes <= bestVotes) continue;
        let isMaximum = true;
        for (let adjacentTheta = thetaStart; adjacentTheta <= thetaEnd && isMaximum; adjacentTheta += 1) {
          for (let adjacentRho = Math.max(0, rho - 4); adjacentRho <= Math.min(rhoCount - 1, rho + 4); adjacentRho += 1) {
            if (accumulator[adjacentTheta * rhoCount + adjacentRho] > votes) {
              isMaximum = false;
              break;
            }
          }
        }
        if (isMaximum) {
          bestVotes = votes;
          bestIndex = theta * rhoCount + rho;
        }
      }
    }
    if (bestIndex < 0) break;
    const theta = Math.floor(bestIndex / rhoCount);
    const rho = bestIndex % rhoCount - rhoOffset;
    lines.push({ theta, rho, votes: bestVotes });
    for (let adjacentTheta = Math.max(0, theta - 4); adjacentTheta <= Math.min(thetaCount - 1, theta + 4); adjacentTheta += 1) {
      for (let adjacentRho = Math.max(0, rho + rhoOffset - 10); adjacentRho <= Math.min(rhoCount - 1, rho + rhoOffset + 10); adjacentRho += 1) {
        accumulator[adjacentTheta * rhoCount + adjacentRho] = 0;
      }
    }
  }
  return lines;
}

function intersectLines(first, second) {
  const firstAngle = first.theta * Math.PI / 180;
  const secondAngle = second.theta * Math.PI / 180;
  const firstCosine = Math.cos(firstAngle);
  const firstSine = Math.sin(firstAngle);
  const secondCosine = Math.cos(secondAngle);
  const secondSine = Math.sin(secondAngle);
  const determinant = firstCosine * secondSine - secondCosine * firstSine;
  if (Math.abs(determinant) < 0.35) return null;
  return {
    x: (first.rho * secondSine - second.rho * firstSine) / determinant,
    y: (firstCosine * second.rho - secondCosine * first.rho) / determinant,
  };
}

function distanceBetween(first, second) {
  return Math.hypot(first.x - second.x, first.y - second.y);
}

function getEdgeSupport(points, gradients, width, height) {
  let samples = 0;
  let supported = 0;
  for (let edge = 0; edge < points.length; edge += 1) {
    const start = points[edge];
    const end = points[(edge + 1) % points.length];
    const length = distanceBetween(start, end);
    const count = Math.max(8, Math.ceil(length / 6));
    for (let index = 1; index < count; index += 1) {
      const fraction = index / count;
      const x = Math.round(start.x + (end.x - start.x) * fraction);
      const y = Math.round(start.y + (end.y - start.y) * fraction);
      let found = false;
      for (let offsetY = -2; offsetY <= 2 && !found; offsetY += 1) {
        for (let offsetX = -2; offsetX <= 2; offsetX += 1) {
          const sampleX = x + offsetX;
          const sampleY = y + offsetY;
          if (sampleX > 0 && sampleY > 0 && sampleX < width - 1 && sampleY < height - 1 && gradients[sampleY * width + sampleX].magnitude > 35) {
            found = true;
            break;
          }
        }
      }
      samples += 1;
      if (found) supported += 1;
    }
  }
  return samples ? supported / samples : 0;
}

function getConvexHull(points) {
  const sorted = points
    .sort((first, second) => first.x - second.x || first.y - second.y)
    .filter((point, index, list) => index === 0 || point.x !== list[index - 1].x || point.y !== list[index - 1].y);
  if (sorted.length < 3) return null;

  const cross = (origin, first, second) => (
    (first.x - origin.x) * (second.y - origin.y)
    - (first.y - origin.y) * (second.x - origin.x)
  );
  const lower = [];
  for (const point of sorted) {
    while (lower.length > 1 && cross(lower[lower.length - 2], lower[lower.length - 1], point) <= 0) lower.pop();
    lower.push(point);
  }
  const upper = [];
  for (let index = sorted.length - 1; index >= 0; index -= 1) {
    const point = sorted[index];
    while (upper.length > 1 && cross(upper[upper.length - 2], upper[upper.length - 1], point) <= 0) upper.pop();
    upper.push(point);
  }
  lower.pop();
  upper.pop();
  return lower.concat(upper);
}

function getMinimumBoundingRectangle(hull) {
  let best = null;
  for (let index = 0; index < hull.length; index += 1) {
    const first = hull[index];
    const second = hull[(index + 1) % hull.length];
    const angle = Math.atan2(second.y - first.y, second.x - first.x);
    const cosine = Math.cos(angle);
    const sine = Math.sin(angle);
    let minU = Infinity;
    let maxU = -Infinity;
    let minV = Infinity;
    let maxV = -Infinity;
    for (const point of hull) {
      const u = point.x * cosine + point.y * sine;
      const v = -point.x * sine + point.y * cosine;
      minU = Math.min(minU, u);
      maxU = Math.max(maxU, u);
      minV = Math.min(minV, v);
      maxV = Math.max(maxV, v);
    }
    const area = (maxU - minU) * (maxV - minV);
    if (best && area >= best.area) continue;
    best = {
      area,
      corners: [
        { x: minU * cosine - minV * sine, y: minU * sine + minV * cosine },
        { x: maxU * cosine - minV * sine, y: maxU * sine + minV * cosine },
        { x: maxU * cosine - maxV * sine, y: maxU * sine + maxV * cosine },
        { x: minU * cosine - maxV * sine, y: minU * sine + maxV * cosine },
      ],
    };
  }
  return best;
}

function coversEnoughOfImage(corners, width, height, area) {
  const horizontalCoverage = (Math.max(...corners.map((corner) => corner.x)) - Math.min(...corners.map((corner) => corner.x))) / width;
  const verticalCoverage = (Math.max(...corners.map((corner) => corner.y)) - Math.min(...corners.map((corner) => corner.y))) / height;
  const areaRatio = area / (width * height);
  return areaRatio >= 0.35 || (areaRatio >= 0.12 && (horizontalCoverage >= 0.68 || verticalCoverage >= 0.68));
}

function findBrightCard(gray, width, height, gradients) {
  const histogram = new Uint32Array(256);
  for (const value of gray) histogram[Math.min(255, Math.max(0, Math.round(value)))] += 1;
  const quantile = (fraction) => {
    const target = Math.floor(gray.length * fraction);
    let cumulative = 0;
    for (let value = 0; value < histogram.length; value += 1) {
      cumulative += histogram[value];
      if (cumulative >= target) return value;
    }
    return 255;
  };
  const thresholds = [...new Set([quantile(0.76), quantile(0.78), quantile(0.8)])]
    .filter((threshold) => threshold >= 35 && threshold <= 185);
  const minimumPixels = Math.max(200, Math.round(width * height * 0.025));
  const minimumCardArea = width * height * 0.06;
  const candidates = new Map();

  for (const threshold of thresholds) {
    const visited = new Uint8Array(gray.length);
    const queue = new Int32Array(gray.length);
    for (let start = 0; start < gray.length; start += 1) {
      if (visited[start] || gray[start] < threshold) continue;
      let head = 0;
      let tail = 0;
      queue[tail++] = start;
      visited[start] = 1;
      let minX = width;
      let maxX = 0;
      let minY = height;
      let maxY = 0;
      while (head < tail) {
        const pixel = queue[head++];
        const x = pixel % width;
        const y = Math.floor(pixel / width);
        minX = Math.min(minX, x);
        maxX = Math.max(maxX, x);
        minY = Math.min(minY, y);
        maxY = Math.max(maxY, y);
        const neighbors = [
          x > 0 ? pixel - 1 : -1,
          x < width - 1 ? pixel + 1 : -1,
          y > 0 ? pixel - width : -1,
          y < height - 1 ? pixel + width : -1,
        ];
        for (const neighbor of neighbors) {
          if (neighbor < 0 || visited[neighbor] || gray[neighbor] < threshold) continue;
          visited[neighbor] = 1;
          queue[tail++] = neighbor;
        }
      }

      const boxWidth = maxX - minX + 1;
      const boxHeight = maxY - minY + 1;
      const aspectRatio = Math.max(boxWidth, boxHeight) / Math.max(1, Math.min(boxWidth, boxHeight));
      const componentArea = tail / gray.length;
      const fillRatio = tail / (boxWidth * boxHeight);
      if (tail < minimumPixels || componentArea > 0.72 || aspectRatio < 1.15 || aspectRatio > 2.35 || fillRatio < 0.4) continue;

      const boundary = [];
      for (let index = 0; index < tail; index += 1) {
        const pixel = queue[index];
        const x = pixel % width;
        const y = Math.floor(pixel / width);
        if (x > 0 && x < width - 1 && y > 0 && y < height - 1
          && gray[pixel - 1] >= threshold && gray[pixel + 1] >= threshold
          && gray[pixel - width] >= threshold && gray[pixel + width] >= threshold) continue;
        boundary.push({ x: x + 0.5, y: y + 0.5 });
      }
      const hull = getConvexHull(boundary);
      if (!hull) continue;
      const rectangle = getMinimumBoundingRectangle(hull);
      const corners = rectangle.corners;
      const firstSide = distanceBetween(corners[0], corners[1]);
      const secondSide = distanceBetween(corners[1], corners[2]);
      const rectangleRatio = Math.max(firstSide, secondSide) / Math.max(1, Math.min(firstSide, secondSide));
      const boxAreaRatio = rectangle.area / gray.length;
      if (rectangleRatio < 1.15 || rectangleRatio > 2.35 || rectangle.area < minimumCardArea
        || boxAreaRatio > 0.72 || !coversEnoughOfImage(corners, width, height, rectangle.area)) continue;
      const support = getEdgeSupport(corners, gradients, width, height);
      if (support < 0.28) continue;
      const score = boxAreaRatio * (0.78 + support * 0.22);
      const centerKey = [
        Math.round(corners.reduce((sum, point) => sum + point.x, 0) / 4 / 10),
        Math.round(corners.reduce((sum, point) => sum + point.y, 0) / 4 / 10),
      ].join(':');
      const existing = candidates.get(centerKey);
      if (!existing || score > existing.score) candidates.set(centerKey, { corners, score });
    }
  }

  const best = Array.from(candidates.values()).sort((first, second) => second.score - first.score)[0];
  return best && best.score >= 0.02 ? best.corners : null;
}

function detectCardBounds(imageData) {
  const { data, width, height } = imageData;
  const gray = new Float32Array(width * height);
  for (let index = 0; index < gray.length; index += 1) {
    const pixel = index * 4;
    gray[index] = data[pixel] * 0.299 + data[pixel + 1] * 0.587 + data[pixel + 2] * 0.114;
  }

  const gradients = new Array(width * height);
  const strengths = [];
  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      const topLeft = gray[(y - 1) * width + x - 1];
      const top = gray[(y - 1) * width + x];
      const topRight = gray[(y - 1) * width + x + 1];
      const left = gray[y * width + x - 1];
      const right = gray[y * width + x + 1];
      const bottomLeft = gray[(y + 1) * width + x - 1];
      const bottom = gray[(y + 1) * width + x];
      const bottomRight = gray[(y + 1) * width + x + 1];
      const gx = -topLeft - 2 * left - bottomLeft + topRight + 2 * right + bottomRight;
      const gy = -topLeft - 2 * top - topRight + bottomLeft + 2 * bottom + bottomRight;
      const magnitude = Math.hypot(gx, gy);
      gradients[y * width + x] = { gx, gy, magnitude };
      if (magnitude > 0) strengths.push(magnitude);
    }
  }
  const brightCard = findBrightCard(gray, width, height, gradients);
  if (brightCard) return brightCard;

  if (strengths.length < Math.min(width, height) * 2) return null;
  strengths.sort((first, second) => first - second);
  const edgeThreshold = Math.max(48, strengths[Math.floor(strengths.length * 0.72)]);
  const edges = [];
  for (let y = 2; y < height - 2; y += 1) {
    for (let x = 2; x < width - 2; x += 1) {
      if (gradients[y * width + x].magnitude >= edgeThreshold) edges.push({ x, y });
    }
  }

  const lines = findCardLines(edges, width, height, gradients);
  const linePairs = [];
  const minimumSeparation = Math.min(width, height) * 0.14;
  for (let first = 0; first < lines.length; first += 1) {
    for (let second = first + 1; second < lines.length; second += 1) {
      const firstLine = lines[first];
      const secondLine = lines[second];
      const angleDifference = Math.abs(firstLine.theta - secondLine.theta);
      const angleDistance = Math.min(angleDifference, 180 - angleDifference);
      const rhoDistance = angleDifference > 90
        ? Math.abs(firstLine.rho + secondLine.rho)
        : Math.abs(firstLine.rho - secondLine.rho);
      if (angleDistance > 20 || rhoDistance < minimumSeparation) continue;
      linePairs.push([firstLine, secondLine]);
    }
  }

  let bestCandidate = null;
  const minimumArea = width * height * 0.06;
  for (let first = 0; first < linePairs.length; first += 1) {
    for (let second = first + 1; second < linePairs.length; second += 1) {
      const [firstLine, secondLine] = linePairs[first];
      const [thirdLine, fourthLine] = linePairs[second];
      const firstAxis = (firstLine.theta + secondLine.theta) / 2;
      const secondAxis = (thirdLine.theta + fourthLine.theta) / 2;
      const axisDifference = Math.abs(firstAxis - secondAxis);
      const perpendicularDifference = Math.min(axisDifference, 180 - axisDifference);
      if (perpendicularDifference < 52 || perpendicularDifference > 128) continue;
      const corners = [
        intersectLines(firstLine, thirdLine),
        intersectLines(firstLine, fourthLine),
        intersectLines(secondLine, fourthLine),
        intersectLines(secondLine, thirdLine),
      ];
      if (corners.some((corner) => !corner || corner.x < -width * 0.04 || corner.y < -height * 0.04 || corner.x > width * 1.04 || corner.y > height * 1.04)) continue;
      const minimumBorderMargin = Math.min(width, height) * 0.055;
      if (corners.some((corner) => corner.x < minimumBorderMargin
        || corner.y < minimumBorderMargin
        || width - corner.x < minimumBorderMargin
        || height - corner.y < minimumBorderMargin)) continue;
      const crossProducts = corners.map((corner, index) => {
        const next = corners[(index + 1) % 4];
        const afterNext = corners[(index + 2) % 4];
        return (next.x - corner.x) * (afterNext.y - next.y) - (next.y - corner.y) * (afterNext.x - next.x);
      });
      if (crossProducts.some((value) => Math.abs(value) < 1) || crossProducts.some((value) => Math.sign(value) !== Math.sign(crossProducts[0]))) continue;

      const sideLengths = corners.map((corner, index) => distanceBetween(corner, corners[(index + 1) % 4]));
      const cardWidth = (sideLengths[0] + sideLengths[2]) / 2;
      const cardHeight = (sideLengths[1] + sideLengths[3]) / 2;
      const aspectRatio = Math.max(cardWidth, cardHeight) / Math.max(1, Math.min(cardWidth, cardHeight));
      const area = Math.abs(corners.reduce((sum, corner, index) => {
        const next = corners[(index + 1) % 4];
        return sum + corner.x * next.y - next.x * corner.y;
      }, 0) / 2);
      if (aspectRatio < 1.12 || aspectRatio > 2.3 || area < minimumArea
        || area > width * height * 0.96 || !coversEnoughOfImage(corners, width, height, area)) continue;

      const support = getEdgeSupport(corners, gradients, width, height);
      if (support < 0.4) continue;
      const centerX = corners.reduce((sum, corner) => sum + corner.x, 0) / 4;
      const centerY = corners.reduce((sum, corner) => sum + corner.y, 0) / 4;
      const centerDistance = Math.hypot(centerX - width / 2, centerY - height / 2) / Math.hypot(width / 2, height / 2);
      const areaScore = area / (width * height);
      const aspectScore = Math.max(0, 1 - Math.abs(aspectRatio - 1.6) / 1.2);
      const centerScore = 1 - Math.min(1, centerDistance);
      const score = areaScore * (0.7 + support * 0.3) * (0.9 + aspectScore * 0.1) * (0.9 + centerScore * 0.1);
      if (!bestCandidate || score > bestCandidate.score) bestCandidate = { corners, score };
    }
  }
  if (!bestCandidate || bestCandidate.score < 0.012) return null;

  let corners = bestCandidate.corners;
  const firstEdge = (distanceBetween(corners[0], corners[1]) + distanceBetween(corners[2], corners[3])) / 2;
  const secondEdge = (distanceBetween(corners[1], corners[2]) + distanceBetween(corners[3], corners[0])) / 2;
  if (secondEdge > firstEdge) corners = [corners[1], corners[2], corners[3], corners[0]];
  return corners;
}

function solveLinearSystem(matrix, values) {
  const size = values.length;
  const coefficients = matrix.map((row, index) => [...row, values[index]]);
  for (let column = 0; column < size; column += 1) {
    let pivotRow = column;
    for (let row = column + 1; row < size; row += 1) {
      if (Math.abs(coefficients[row][column]) > Math.abs(coefficients[pivotRow][column])) pivotRow = row;
    }
    if (Math.abs(coefficients[pivotRow][column]) < 1e-10) throw new Error('Impossible de redresser automatiquement cette carte.');
    [coefficients[column], coefficients[pivotRow]] = [coefficients[pivotRow], coefficients[column]];
    const pivot = coefficients[column][column];
    for (let entry = column; entry <= size; entry += 1) coefficients[column][entry] /= pivot;
    for (let row = 0; row < size; row += 1) {
      if (row === column) continue;
      const factor = coefficients[row][column];
      for (let entry = column; entry <= size; entry += 1) coefficients[row][entry] -= factor * coefficients[column][entry];
    }
  }
  return coefficients.map((row) => row[size]);
}

function orderCornersForRectification(corners) {
  const center = corners.reduce(
    (result, corner) => ({ x: result.x + corner.x / corners.length, y: result.y + corner.y / corners.length }),
    { x: 0, y: 0 },
  );
  const ordered = [...corners].sort((first, second) => (
    Math.atan2(first.y - center.y, first.x - center.x)
    - Math.atan2(second.y - center.y, second.x - center.x)
  ));
  const topLeftIndex = ordered.reduce((bestIndex, corner, index) => (
    corner.x + corner.y < ordered[bestIndex].x + ordered[bestIndex].y ? index : bestIndex
  ), 0);
  return Array.from({ length: ordered.length }, (_, index) => ordered[(topLeftIndex + index) % ordered.length]);
}

function rectifyCard(sourceCanvas, bounds, scale) {
  let corners = orderCornersForRectification(
    bounds.map((corner) => ({ x: corner.x / scale, y: corner.y / scale })),
  );
  const horizontalLength = (distanceBetween(corners[0], corners[1]) + distanceBetween(corners[3], corners[2])) / 2;
  const verticalLength = (distanceBetween(corners[0], corners[3]) + distanceBetween(corners[1], corners[2])) / 2;
  if (verticalLength > horizontalLength) corners = [corners[3], corners[0], corners[1], corners[2]];
  const topWidth = distanceBetween(corners[0], corners[1]);
  const bottomWidth = distanceBetween(corners[3], corners[2]);
  const leftHeight = distanceBetween(corners[0], corners[3]);
  const rightHeight = distanceBetween(corners[1], corners[2]);
  const cardWidth = Math.max(1, Math.round((topWidth + bottomWidth) / 2));
  const cardHeight = Math.max(1, Math.round((leftHeight + rightHeight) / 2));
  const downscale = Math.min(1, MAX_IMAGE_EDGE / Math.max(cardWidth, cardHeight));
  const width = Math.max(1, Math.round(cardWidth * downscale));
  const height = Math.max(1, Math.round(cardHeight * downscale));
  const destinations = [
    { x: 0, y: 0 },
    { x: width - 1, y: 0 },
    { x: width - 1, y: height - 1 },
    { x: 0, y: height - 1 },
  ];
  const matrix = [];
  const values = [];
  for (let index = 0; index < 4; index += 1) {
    const { x, y } = destinations[index];
    const { x: sourceX, y: sourceY } = corners[index];
    matrix.push([x, y, 1, 0, 0, 0, -sourceX * x, -sourceX * y]);
    values.push(sourceX);
    matrix.push([0, 0, 0, x, y, 1, -sourceY * x, -sourceY * y]);
    values.push(sourceY);
  }
  const [a, b, c, d, e, f, g, h] = solveLinearSystem(matrix, values);
  const sourceContext = sourceCanvas.getContext('2d', { willReadFrequently: true });
  if (!sourceContext) throw new Error('Impossible de préparer cette image.');
  const sourcePixels = sourceContext.getImageData(0, 0, sourceCanvas.width, sourceCanvas.height);
  const source = sourcePixels.data;
  const output = document.createElement('canvas');
  output.width = width;
  output.height = height;
  const outputContext = output.getContext('2d');
  if (!outputContext) throw new Error('Impossible de redresser automatiquement cette carte.');
  const outputPixels = outputContext.createImageData(width, height);
  const target = outputPixels.data;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const divisor = g * x + h * y + 1;
      const sourceX = (a * x + b * y + c) / divisor;
      const sourceY = (d * x + e * y + f) / divisor;
      if (sourceX < 0 || sourceY < 0 || sourceX >= sourceCanvas.width - 1 || sourceY >= sourceCanvas.height - 1) continue;
      const left = Math.floor(sourceX);
      const top = Math.floor(sourceY);
      const horizontal = sourceX - left;
      const vertical = sourceY - top;
      const outputOffset = (y * width + x) * 4;
      for (let channel = 0; channel < 4; channel += 1) {
        const topLeft = source[(top * sourceCanvas.width + left) * 4 + channel];
        const topRight = source[(top * sourceCanvas.width + left + 1) * 4 + channel];
        const bottomLeft = source[((top + 1) * sourceCanvas.width + left) * 4 + channel];
        const bottomRight = source[((top + 1) * sourceCanvas.width + left + 1) * 4 + channel];
        const topColor = topLeft + (topRight - topLeft) * horizontal;
        const bottomColor = bottomLeft + (bottomRight - bottomLeft) * horizontal;
        target[outputOffset + channel] = Math.round(topColor + (bottomColor - topColor) * vertical);
      }
    }
  }
  outputContext.putImageData(outputPixels, 0, 0);
  return {
    width,
    height,
    dataUrl: output.toDataURL('image/jpeg', 0.92),
  };
}

function findDocumentBounds(canvas) {
  const detectorScale = Math.min(1, CARD_DETECTION_MAX_EDGE / Math.max(canvas.width, canvas.height));
  const detectorWidth = Math.max(1, Math.round(canvas.width * detectorScale));
  const detectorHeight = Math.max(1, Math.round(canvas.height * detectorScale));
  const detectorCanvas = document.createElement('canvas');
  detectorCanvas.width = detectorWidth;
  detectorCanvas.height = detectorHeight;
  const detectorContext = detectorCanvas.getContext('2d', { willReadFrequently: true });
  if (!detectorContext) throw new Error('Impossible d’analyser cette image.');
  detectorContext.drawImage(canvas, 0, 0, detectorWidth, detectorHeight);
  return {
    bounds: detectCardBounds(detectorContext.getImageData(0, 0, detectorWidth, detectorHeight)),
    scale: detectorScale,
  };
}

function getSuggestedCrop(bounds, scale, width, height) {
  if (!bounds) return { x: 0, y: 0, width: 1, height: 1 };
  const left = Math.max(0, Math.min(...bounds.map((corner) => corner.x / scale)) / width);
  const top = Math.max(0, Math.min(...bounds.map((corner) => corner.y / scale)) / height);
  const right = Math.min(1, Math.max(...bounds.map((corner) => corner.x / scale)) / width);
  const bottom = Math.min(1, Math.max(...bounds.map((corner) => corner.y / scale)) / height);
  const paddingX = (right - left) * 0.08;
  const paddingY = (bottom - top) * 0.08;
  const paddedLeft = Math.max(0, left - paddingX);
  const paddedTop = Math.max(0, top - paddingY);
  return {
    x: paddedLeft,
    y: paddedTop,
    width: Math.min(1, right + paddingX) - paddedLeft,
    height: Math.min(1, bottom + paddingY) - paddedTop,
  };
}

function prepareImage(image) {
  const { canvas } = getImagePixels(image, MAX_IMAGE_EDGE, false);
  const { bounds, scale } = findDocumentBounds(canvas);
  const originalDataUrl = canvas.toDataURL('image/jpeg', 0.9);
  const suggestedCrop = getSuggestedCrop(bounds, scale, canvas.width, canvas.height);
  if (bounds) {
    const rectified = rectifyCard(canvas, bounds, scale);
    return { ...rectified, originalDataUrl, suggestedCrop, croppedToCard: true };
  }
  return {
    width: canvas.width,
    height: canvas.height,
    dataUrl: originalDataUrl,
    suggestedCrop,
    croppedToCard: false,
  };
}

async function databaseRequest(mode, operation) {
  const database = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(STORE_NAME, mode);
    const request = operation(transaction.objectStore(STORE_NAME));
    request.addEventListener('success', () => resolve(request.result), { once: true });
    request.addEventListener('error', () => reject(request.error), { once: true });
    transaction.addEventListener('abort', () => reject(transaction.error || new Error('La transaction a été annulée.')), { once: true });
  });
}

function showToast(message, isError = false) {
  window.clearTimeout(state.toastTimeout);
  elements.toast.textContent = message;
  elements.toast.classList.toggle('is-error', isError);
  elements.toast.classList.add('is-visible');
  state.toastTimeout = window.setTimeout(() => elements.toast.classList.remove('is-visible'), 3000);
}

function updateSaveStatus(message) {
  elements.saveStatus.textContent = message;
}

function render() {
  renderImageList();
  const imageCount = state.images.length;
  const pageCount = Math.ceil(imageCount / state.layout);
  state.currentPage = Math.max(0, Math.min(state.currentPage, pageCount - 1));
  renderPaper();
  elements.imageCount.textContent = String(imageCount);
  elements.clearImages.hidden = imageCount === 0;
  elements.saveProject.disabled = imageCount === 0;
  elements.exportPdf.disabled = imageCount === 0;
  elements.previewEmpty.hidden = imageCount !== 0;
  elements.pageCount.textContent = pageCount === 0 ? '0 page' : `Page ${state.currentPage + 1} sur ${pageCount}`;
  elements.previousPage.disabled = state.currentPage === 0;
  elements.nextPage.disabled = state.currentPage >= pageCount - 1;
  elements.paper.classList.toggle('landscape', state.orientation === 'landscape');
  elements.paperOrientation.textContent = state.orientation === 'landscape' ? 'Paysage' : 'Portrait';
}

function renderImageList() {
  elements.imageList.replaceChildren();
  if (state.images.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'empty-list';
    empty.textContent = 'Vos images apparaîtront ici.';
    elements.imageList.append(empty);
    return;
  }

  state.images.forEach((image, index) => {
    const item = document.createElement('div');
    item.className = 'image-item';

    const main = document.createElement('div');
    main.className = 'image-main';
    const thumbnail = document.createElement('img');
    thumbnail.className = 'image-thumb';
    thumbnail.src = image.dataUrl;
    thumbnail.alt = '';

    const info = document.createElement('div');
    info.className = 'image-info';
    const name = document.createElement('span');
    name.className = 'image-name';
    name.textContent = image.name;
    const subtitle = document.createElement('span');
    subtitle.className = 'image-subtitle';
    subtitle.textContent = `Image ${index + 1} · ${image.width} × ${image.height}`;
    info.append(name, subtitle);

    const actions = document.createElement('div');
    actions.className = 'image-actions';
    actions.append(
      createIconButton('↗', 'Rogner l’image', () => openCropDialog(image.id)),
      createIconButton('↻', 'Tourner l’image de 90° vers la droite', () => { void rotateImage(image.id); }),
      createIconButton('↑', 'Déplacer vers le haut', () => moveImage(index, -1), index === 0),
      createIconButton('↓', 'Déplacer vers le bas', () => moveImage(index, 1), index === state.images.length - 1),
      createIconButton('×', 'Retirer l’image', () => removeImage(image.id), false, 'remove-image'),
    );

    const zoomControls = document.createElement('div');
    zoomControls.className = 'image-zoom-controls';
    const zoom = getImageZoom(image);
    zoomControls.append(
      createIconButton('−', 'Dézoomer cette image', () => adjustImageZoom(image.id, -IMAGE_ZOOM_STEP), zoom <= MIN_IMAGE_ZOOM, 'zoom-button'),
    );
    const zoomLevel = document.createElement('span');
    zoomLevel.className = 'zoom-level';
    zoomLevel.textContent = `Zoom ${Math.round(zoom * 100)} %`;
    zoomControls.append(
      zoomLevel,
      createIconButton('+', 'Zoomer cette image', () => adjustImageZoom(image.id, IMAGE_ZOOM_STEP), zoom >= MAX_IMAGE_ZOOM, 'zoom-button'),
    );

    main.append(thumbnail, info, actions);
    item.append(main, zoomControls);
    elements.imageList.append(item);
  });
}

function getImageZoom(image) {
  if (!Number.isFinite(image.zoom)) return MIN_IMAGE_ZOOM;
  return Math.min(MAX_IMAGE_ZOOM, Math.max(MIN_IMAGE_ZOOM, image.zoom));
}

function adjustImageZoom(id, amount) {
  const image = state.images.find((item) => item.id === id);
  if (!image) return;
  image.zoom = Math.round((getImageZoom(image) + amount) * 10) / 10;
  image.zoom = getImageZoom(image);
  render();
  updateSaveStatus('Modifications non enregistrées');
}

async function rotateImage(id) {
  const image = state.images.find((item) => item.id === id);
  if (!image) return;
  try {
    const sources = [image.dataUrl, image.originalDataUrl].filter(Boolean);
    const rotated = await Promise.all(sources.map(async (dataUrl) => {
      const source = await loadImage(dataUrl);
      const canvas = document.createElement('canvas');
      canvas.width = source.naturalHeight;
      canvas.height = source.naturalWidth;
      const context = canvas.getContext('2d');
      if (!context) throw new Error('Impossible de tourner cette image.');
      context.translate(canvas.width / 2, canvas.height / 2);
      context.rotate(Math.PI / 2);
      context.drawImage(source, -source.naturalWidth / 2, -source.naturalHeight / 2);
      return {
        dataUrl: canvas.toDataURL('image/jpeg', 0.92),
        width: canvas.width,
        height: canvas.height,
      };
    }));
    image.dataUrl = rotated[0].dataUrl;
    image.width = rotated[0].width;
    image.height = rotated[0].height;
    if (image.originalDataUrl) image.originalDataUrl = rotated[1].dataUrl;
    if (image.suggestedCrop) {
      const { x, y, width, height } = image.suggestedCrop;
      image.suggestedCrop = { x: 1 - y - height, y: x, width: height, height: width };
    }
    render();
    updateSaveStatus('Modifications non enregistrées');
    showToast('Image tournée de 90°.');
  } catch (error) {
    showToast(error.message || 'Impossible de tourner cette image.', true);
  }
}

function createIconButton(label, title, action, disabled = false, extraClass = '') {
  const button = document.createElement('button');
  button.className = `icon-button ${extraClass}`.trim();
  button.type = 'button';
  button.textContent = label;
  button.title = title;
  button.setAttribute('aria-label', title);
  button.disabled = disabled;
  button.addEventListener('click', action);
  return button;
}

function renderPaper() {
  const start = state.currentPage * state.layout;
  const imagesToShow = state.images.slice(start, start + state.layout);
  elements.paperGrid.className = `paper-grid grid-${state.layout}`;
  elements.paperGrid.replaceChildren();

  for (let index = 0; index < state.layout; index += 1) {
    const slot = document.createElement('div');
    slot.className = 'paper-slot';
    if (imagesToShow[index]) {
      const sourceImage = imagesToShow[index];
      const image = document.createElement('img');
      image.src = sourceImage.dataUrl;
      image.alt = sourceImage.name;
      image.style.setProperty('--image-zoom', String(getImageZoom(sourceImage)));
      slot.append(image);
    } else {
      slot.classList.add('paper-slot-empty');
      slot.textContent = `EMPLACEMENT ${index + 1}`;
    }
    elements.paperGrid.append(slot);
  }
}

function moveImage(index, offset) {
  const targetIndex = index + offset;
  if (targetIndex < 0 || targetIndex >= state.images.length) return;
  [state.images[index], state.images[targetIndex]] = [state.images[targetIndex], state.images[index]];
  render();
}

function removeImage(id) {
  state.images = state.images.filter((image) => image.id !== id);
  render();
}

function fileToImage(file) {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const image = new Image();
    image.addEventListener('load', () => {
      URL.revokeObjectURL(objectUrl);
      try {
        resolve({
          id: crypto.randomUUID(),
          name: file.name,
          ...prepareImage(image),
          zoom: MIN_IMAGE_ZOOM,
        });
      } catch (error) {
        reject(new Error(`Impossible de préparer « ${file.name} » : ${error.message}`));
      }
    }, { once: true });
    image.addEventListener('error', () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error(`Impossible de lire « ${file.name} ».`));
    }, { once: true });
    image.src = objectUrl;
  });
}

async function addFiles(fileList) {
  const files = Array.from(fileList).filter((file) => file.type.startsWith('image/'));
  if (!files.length) {
    showToast('Choisissez au moins une image (JPG, PNG ou WEBP).', true);
    return;
  }
  const results = await Promise.allSettled(files.map(fileToImage));
  const addedImages = results.filter((result) => result.status === 'fulfilled').map((result) => result.value);
  state.images.push(...addedImages);
  render();
  const failures = results.filter((result) => result.status === 'rejected');
  if (failures.length) {
    showToast(`${addedImages.length} image(s) ajoutée(s), ${failures.length} fichier(s) illisible(s).`, true);
  } else {
    const croppedCount = addedImages.filter((image) => image.croppedToCard).length;
    const documentLabel = croppedCount > 1 ? 'documents détectés et recadrés' : 'document détecté et recadré';
    const imageLabel = addedImages.length > 1 ? 'images conservées sans recadrage' : 'image conservée sans recadrage';
    showToast(croppedCount
      ? `${croppedCount} ${documentLabel} sur ${addedImages.length} image(s).`
      : `Aucun document détecté : ${addedImages.length} ${imageLabel}.`);
  }
  updateSaveStatus('Modifications non enregistrées');
}

function openCropDialog(id) {
  const image = state.images.find((item) => item.id === id);
  if (!image) return;
  state.croppingImageId = id;
  state.cropSuggestedRect = image.suggestedCrop || { x: 0, y: 0, width: 1, height: 1 };
  state.cropRect = { ...state.cropSuggestedRect };
  elements.cropImage.src = image.originalDataUrl || image.dataUrl;
  elements.cropDialog.showModal();
  updateCropSelection();
}

function updateCropSelection() {
  const { x, y, width, height } = state.cropRect;
  elements.cropSelection.style.left = `${x * 100}%`;
  elements.cropSelection.style.top = `${y * 100}%`;
  elements.cropSelection.style.width = `${width * 100}%`;
  elements.cropSelection.style.height = `${height * 100}%`;
}

function resetCropSelection() {
  state.cropRect = { ...state.cropSuggestedRect };
  updateCropSelection();
}

function handleCropPointerDown(event) {
  if (event.button !== 0) return;
  const bounds = elements.cropImage.getBoundingClientRect();
  const x = Math.max(0, Math.min(1, (event.clientX - bounds.left) / bounds.width));
  const y = Math.max(0, Math.min(1, (event.clientY - bounds.top) / bounds.height));
  state.dragStart = { x, y };
  state.cropRect = { x, y, width: 0, height: 0 };
  elements.cropStage.setPointerCapture(event.pointerId);
  updateCropSelection();
}

function handleCropPointerMove(event) {
  if (!state.dragStart) return;
  const bounds = elements.cropImage.getBoundingClientRect();
  const x = Math.max(0, Math.min(1, (event.clientX - bounds.left) / bounds.width));
  const y = Math.max(0, Math.min(1, (event.clientY - bounds.top) / bounds.height));
  const left = Math.min(state.dragStart.x, x);
  const top = Math.min(state.dragStart.y, y);
  state.cropRect = {
    x: left,
    y: top,
    width: Math.abs(x - state.dragStart.x),
    height: Math.abs(y - state.dragStart.y),
  };
  updateCropSelection();
}

function handleCropPointerUp() {
  if (!state.dragStart) return;
  state.dragStart = null;
  if (state.cropRect.width < 0.02 || state.cropRect.height < 0.02) {
    resetCropSelection();
  }
}

function applyCrop() {
  const image = state.images.find((item) => item.id === state.croppingImageId);
  if (!image) {
    elements.cropDialog.close();
    return;
  }
  const sourceDataUrl = image.originalDataUrl || image.dataUrl;
  const source = new Image();
  source.addEventListener('load', () => {
    const sx = Math.round(state.cropRect.x * source.naturalWidth);
    const sy = Math.round(state.cropRect.y * source.naturalHeight);
    const width = Math.max(1, Math.round(state.cropRect.width * source.naturalWidth));
    const height = Math.max(1, Math.round(state.cropRect.height * source.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    if (!context) {
      showToast('Impossible de rogner cette image.', true);
      return;
    }
    context.drawImage(source, sx, sy, width, height, 0, 0, width, height);
    let result = {
      width,
      height,
      dataUrl: canvas.toDataURL('image/jpeg', 0.9),
    };
    let wasRectified = false;
    let rectificationFailed = false;
    const { bounds, scale } = findDocumentBounds(canvas);
    if (bounds) {
      try {
        result = rectifyCard(canvas, bounds, scale);
        wasRectified = true;
      } catch {
        rectificationFailed = true;
      }
    }
    image.dataUrl = result.dataUrl;
    delete image.originalDataUrl;
    image.suggestedCrop = { x: 0, y: 0, width: 1, height: 1 };
    image.croppedToCard = wasRectified;
    image.width = result.width;
    image.height = result.height;
    render();
    elements.cropDialog.close();
    showToast(rectificationFailed
      ? 'Cadre appliqué, mais le redressement automatique a échoué.'
      : wasRectified ? 'Document recadré et redressé.' : 'Recadrage manuel appliqué.',
    rectificationFailed);
    updateSaveStatus('Modifications non enregistrées');
  }, { once: true });
  source.addEventListener('error', () => showToast('Impossible de rogner cette image.', true), { once: true });
  source.src = sourceDataUrl;
}

function openSaveDialog() {
  elements.projectName.value = '';
  elements.saveDialog.showModal();
  elements.projectName.focus();
}

async function saveProject(name) {
  if (window.location.protocol === 'file:') {
    const project = {
      id: crypto.randomUUID(),
      name: name.trim(),
      images: state.images.map((image) => ({ ...image, zoom: getImageZoom(image) })),
      layout: state.layout,
      orientation: state.orientation,
      updatedAt: new Date().toISOString(),
    };
    await databaseRequest('readwrite', (store) => store.put(project));
    updateSaveStatus('Enregistré sur cet appareil (mode local)');
    showToast('Projet enregistré sur cet appareil. Ouvrez le site avec une adresse web pour utiliser Firebase.');
    elements.saveDialog.close();
    return;
  }
  const user = await getFirebaseUser();
  const projectId = crypto.randomUUID();
  const uploadedPaths = [];
  const project = {
    id: projectId,
    name: name.trim(),
    images: [],
    layout: state.layout,
    orientation: state.orientation,
    updatedAt: new Date().toISOString(),
  };
  try {
    for (const image of state.images) {
      const blob = image.storagePath
        ? new Blob([await firebaseServices.storage.ref(image.storagePath).getBytes(MAX_STORED_IMAGE_SIZE)], { type: 'image/jpeg' })
        : await (await fetch(image.dataUrl)).blob();
      if (blob.size > MAX_STORED_IMAGE_SIZE) throw new Error('Une image dépasse la limite de stockage de 20 Mo.');
      const storagePath = `users/${user.uid}/projects/${projectId}/${image.id}.jpg`;
      const imageReference = firebaseServices.storage.ref(storagePath);
      await imageReference.put(blob, { contentType: blob.type || 'image/jpeg' });
      uploadedPaths.push(storagePath);
      project.images.push({
        id: image.id,
        name: image.name,
        width: image.width,
        height: image.height,
        zoom: getImageZoom(image),
        croppedToCard: Boolean(image.croppedToCard),
        storagePath,
        dataUrl: await imageReference.getDownloadURL(),
      });
    }

    await firebaseServices.firestore
      .collection('users').doc(user.uid)
      .collection('projects').doc(projectId)
      .set(project);
    updateSaveStatus('Connecté à Firebase');
    showToast('Projet enregistré dans Firebase.');
    elements.saveDialog.close();
  } catch (error) {
    const cleanupResults = await Promise.allSettled(
      uploadedPaths.map((path) => firebaseServices.storage.ref(path).delete()),
    );
    const cleanupFailed = cleanupResults.some((result) => result.status === 'rejected');
    const message = getFirebaseErrorMessage(error);
    throw new Error(cleanupFailed ? `${message} Le nettoyage des images incomplètes a échoué.` : message);
  }
}

async function renderProjects() {
  elements.projectsList.replaceChildren();
  let localProjects = [];
  try {
    localProjects = await databaseRequest('readonly', (store) => store.getAll());
  } catch (error) {
    showToast(`Projets locaux indisponibles : ${error.message || 'erreur de base de données.'}`, true);
  }

  let cloudProjects = [];
  try {
    const user = await getFirebaseUser();
    const snapshot = await firebaseServices.firestore
      .collection('users').doc(user.uid)
      .collection('projects').get();
    cloudProjects = snapshot.docs.map((document) => ({ ...document.data(), id: document.id, source: 'firebase' }));
  } catch (error) {
    showToast(getFirebaseErrorMessage(error), true);
  }

  const projects = [
    ...cloudProjects,
    ...localProjects.filter((localProject) => !cloudProjects.some((cloudProject) => cloudProject.id === localProject.id))
      .map((project) => ({ ...project, source: 'device' })),
  ].sort((first, second) => second.updatedAt.localeCompare(first.updatedAt));
  if (projects.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'projects-empty';
    empty.textContent = 'Aucun projet enregistré pour le moment.';
    elements.projectsList.append(empty);
    return;
  }
  projects.forEach((project) => {
    const row = document.createElement('div');
    row.className = 'project-row';
    const info = document.createElement('div');
    info.className = 'project-row-info';
    const name = document.createElement('span');
    name.className = 'project-row-name';
    name.textContent = project.name;
    const meta = document.createElement('span');
    meta.className = 'project-row-meta';
    const date = new Date(project.updatedAt).toLocaleDateString('fr-FR');
    const location = project.source === 'firebase' ? 'Firebase' : 'cet appareil';
    meta.textContent = `${project.images.length} image(s) · ${location} · Modifié le ${date}`;
    info.append(name, meta);

    const actions = document.createElement('div');
    actions.className = 'project-row-actions';
    const loadButton = document.createElement('button');
    loadButton.className = 'button button-outline';
    loadButton.type = 'button';
    loadButton.textContent = 'Ouvrir';
    loadButton.addEventListener('click', () => loadProject(project));
    const deleteButton = document.createElement('button');
    deleteButton.className = 'button button-outline';
    deleteButton.type = 'button';
    deleteButton.textContent = 'Supprimer';
    deleteButton.addEventListener('click', () => deleteProject(project));
    actions.append(loadButton, deleteButton);
    row.append(info, actions);
    elements.projectsList.append(row);
  });
}

async function loadProject(project) {
  try {
    const images = project.source === 'firebase'
      ? await Promise.all(project.images.map(async (image) => ({
        ...image,
        dataUrl: image.dataUrl || await firebaseServices.storage.ref(image.storagePath).getDownloadURL(),
      })))
      : project.images;
    state.images = images.map((image) => ({ ...image, zoom: getImageZoom(image) }));
  } catch (error) {
    showToast(getFirebaseErrorMessage(error), true);
    return;
  }
  state.layout = project.layout;
  state.orientation = project.orientation;
  elements.layoutSelect.value = String(state.layout);
  document.querySelector(`input[name="orientation"][value="${state.orientation}"]`).checked = true;
  render();
  updateSaveStatus(project.source === 'firebase' ? 'Projet chargé depuis Firebase' : 'Projet chargé depuis cet appareil');
  elements.projectsDialog.close();
  showToast(`« ${project.name} » est ouvert.`);
}

async function deleteProject(project) {
  try {
    if (project.source === 'firebase') {
      const user = await getFirebaseUser();
      await Promise.all(project.images
        .filter((image) => image.storagePath)
        .map((image) => firebaseServices.storage.ref(image.storagePath).delete()));
      await firebaseServices.firestore
        .collection('users').doc(user.uid)
        .collection('projects').doc(project.id)
        .delete();
    } else {
      await databaseRequest('readwrite', (store) => store.delete(project.id));
    }
    await renderProjects();
    showToast(project.source === 'firebase' ? 'Projet supprimé de Firebase.' : 'Projet supprimé de cet appareil.');
  } catch (error) {
    showToast(getFirebaseErrorMessage(error), true);
  }
}

function canvasToJpegBytes(canvas) {
  const data = canvas.toDataURL('image/jpeg', 0.94).split(',')[1];
  const binary = atob(data);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

function concatBytes(chunks) {
  const result = new Uint8Array(chunks.reduce((total, chunk) => total + chunk.length, 0));
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.length;
  }
  return result;
}

function createPdf(pageImages) {
  const encoder = new TextEncoder();
  const pageIds = pageImages.map((_, index) => 3 + index * 3);
  const objects = [];
  objects[1] = encoder.encode('<< /Type /Catalog /Pages 2 0 R >>');
  objects[2] = encoder.encode(`<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageImages.length} >>`);

  pageImages.forEach((jpeg, index) => {
    const pageId = pageIds[index];
    const contentId = pageId + 1;
    const imageId = pageId + 2;
    const isLandscape = state.orientation === 'landscape';
    const pageWidth = isLandscape ? PDF_PAGE_HEIGHT : PDF_PAGE_WIDTH;
    const pageHeight = isLandscape ? PDF_PAGE_WIDTH : PDF_PAGE_HEIGHT;
    const content = encoder.encode(`q\n${pageWidth} 0 0 ${pageHeight} 0 0 cm\n/Im0 Do\nQ`);
    objects[pageId] = encoder.encode(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageWidth} ${pageHeight}] /Resources << /XObject << /Im0 ${imageId} 0 R >> >> /Contents ${contentId} 0 R >>`);
    objects[contentId] = concatBytes([
      encoder.encode(`<< /Length ${content.length} >>\nstream\n`),
      content,
      encoder.encode('\nendstream'),
    ]);
    objects[imageId] = concatBytes([
      encoder.encode(`<< /Type /XObject /Subtype /Image /Width ${jpeg.width} /Height ${jpeg.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.bytes.length} >>\nstream\n`),
      jpeg.bytes,
      encoder.encode('\nendstream'),
    ]);
  });

  const chunks = [encoder.encode('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n')];
  const offsets = [0];
  let length = chunks[0].length;
  for (let id = 1; id < objects.length; id += 1) {
    const objectChunk = concatBytes([
      encoder.encode(`${id} 0 obj\n`),
      objects[id],
      encoder.encode('\nendobj\n'),
    ]);
    offsets[id] = length;
    chunks.push(objectChunk);
    length += objectChunk.length;
  }
  const xrefOffset = length;
  const xref = `xref\n0 ${objects.length}\n0000000000 65535 f \n${offsets.slice(1).map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objects.length} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`;
  chunks.push(encoder.encode(xref));
  return new Blob(chunks, { type: 'application/pdf' });
}

function loadImage(dataUrl) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.addEventListener('load', () => resolve(image), { once: true });
    image.addEventListener('error', () => reject(new Error('Impossible de préparer une image pour le PDF.')), { once: true });
    image.src = dataUrl;
  });
}

function drawImageInSlot(context, image, x, y, width, height, zoom = MIN_IMAGE_ZOOM) {
  const scale = Math.min(width / image.naturalWidth, height / image.naturalHeight);
  const drawWidth = image.naturalWidth * scale;
  const drawHeight = image.naturalHeight * scale;
  const normalizedZoom = getImageZoom({ zoom });
  context.save();
  context.beginPath();
  context.rect(x, y, width, height);
  context.clip();
  context.translate(x + width / 2, y + height / 2);
  context.scale(normalizedZoom, normalizedZoom);
  context.drawImage(image, -drawWidth / 2, -drawHeight / 2, drawWidth, drawHeight);
  context.restore();
}

async function exportPdf() {
  if (state.images.length === 0) return;
  elements.exportPdf.disabled = true;
  elements.exportPdf.textContent = 'Préparation…';
  try {
    const loadedImages = await Promise.all(state.images.map((image) => loadImage(image.dataUrl)));
    const slotsPerPage = state.layout;
    const rows = state.layout === 1 ? 1 : state.layout === 2 ? 2 : state.layout === 3 ? (state.orientation === 'landscape' ? 1 : 3) : state.layout === 4 ? 2 : 3;
    const columns = state.layout === 1 || state.layout === 2 || (state.layout === 3 && state.orientation === 'portrait') ? 1 : state.layout === 3 ? 3 : 2;
    const pageWidth = state.orientation === 'landscape' ? 3508 : 2480;
    const pageHeight = state.orientation === 'landscape' ? 2480 : 3508;
    const margin = 105;
    const gap = 34;
    const slotWidth = (pageWidth - margin * 2 - gap * (columns - 1)) / columns;
    const slotHeight = (pageHeight - margin * 2 - gap * (rows - 1)) / rows;
    const pageImages = [];

    for (let start = 0; start < loadedImages.length; start += slotsPerPage) {
      const canvas = document.createElement('canvas');
      canvas.width = pageWidth;
      canvas.height = pageHeight;
      const context = canvas.getContext('2d');
      if (!context) throw new Error('Impossible de créer une page PDF.');
      context.fillStyle = '#fff';
      context.fillRect(0, 0, pageWidth, pageHeight);

      for (let slot = 0; slot < slotsPerPage && start + slot < loadedImages.length; slot += 1) {
        const row = Math.floor(slot / columns);
        const column = slot % columns;
        drawImageInSlot(
          context,
          loadedImages[start + slot],
          margin + column * (slotWidth + gap),
          margin + row * (slotHeight + gap),
          slotWidth,
          slotHeight,
          state.images[start + slot].zoom,
        );
      }
      pageImages.push({ bytes: canvasToJpegBytes(canvas), width: pageWidth, height: pageHeight });
    }

    const blob = createPdf(pageImages);
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'sky-car-composition-a4.pdf';
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast('Votre PDF A4 est prêt.');
  } catch (error) {
    showToast(error.message || 'Impossible de créer le PDF.', true);
  } finally {
    elements.exportPdf.disabled = state.images.length === 0;
    elements.exportPdf.innerHTML = '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 3v9m0 0 3.5-3.5M10 12 6.5 8.5"/><path d="M4 13v3.5h12V13"/></svg> Exporter en PDF';
  }
}

elements.imageInput.addEventListener('change', async (event) => {
  await addFiles(event.target.files);
  event.target.value = '';
});

for (const eventName of ['dragenter', 'dragover']) {
  elements.uploadZone.addEventListener(eventName, (event) => {
    event.preventDefault();
    elements.uploadZone.classList.add('is-dragging');
  });
}
for (const eventName of ['dragleave', 'drop']) {
  elements.uploadZone.addEventListener(eventName, (event) => {
    event.preventDefault();
    elements.uploadZone.classList.remove('is-dragging');
    if (eventName === 'drop') void addFiles(event.dataTransfer.files);
  });
}

elements.clearImages.addEventListener('click', () => {
  state.images = [];
  render();
  updateSaveStatus('Modifications non enregistrées');
});
elements.layoutSelect.addEventListener('change', () => {
  state.layout = Number(elements.layoutSelect.value);
  state.currentPage = 0;
  render();
  updateSaveStatus('Modifications non enregistrées');
});
elements.previousPage.addEventListener('click', () => {
  state.currentPage = Math.max(0, state.currentPage - 1);
  render();
});
elements.nextPage.addEventListener('click', () => {
  state.currentPage += 1;
  render();
});
document.querySelectorAll('input[name="orientation"]').forEach((input) => {
  input.addEventListener('change', () => {
    state.orientation = input.value;
    render();
    updateSaveStatus('Modifications non enregistrées');
  });
});
elements.cropStage.addEventListener('pointerdown', handleCropPointerDown);
elements.cropStage.addEventListener('pointermove', handleCropPointerMove);
elements.cropStage.addEventListener('pointerup', handleCropPointerUp);
elements.cropStage.addEventListener('pointercancel', handleCropPointerUp);
elements.resetCrop.addEventListener('click', resetCropSelection);
document.querySelector('#cancelCrop').addEventListener('click', () => elements.cropDialog.close());
document.querySelector('#applyCrop').addEventListener('click', applyCrop);
elements.saveProject.addEventListener('click', openSaveDialog);
document.querySelector('#cancelSave').addEventListener('click', () => elements.saveDialog.close());
elements.saveForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  try {
    await saveProject(elements.projectName.value);
  } catch (error) {
    showToast(getFirebaseErrorMessage(error), true);
  }
});
document.querySelector('#openProjects').addEventListener('click', async () => {
  elements.projectsDialog.showModal();
  await renderProjects();
});
document.querySelector('#closeProjects').addEventListener('click', () => elements.projectsDialog.close());
document.querySelector('#projectsHome').addEventListener('click', () => {
  elements.projectsDialog.close();
  window.location.hash = 'home';
  document.querySelector('#home').scrollIntoView({ behavior: 'smooth' });
});
elements.exportPdf.addEventListener('click', exportPdf);

render();
if (firebaseServices) {
  getFirebaseUser()
    .then(() => updateSaveStatus('Connecté à Firebase'))
    .catch((error) => {
      elements.saveStatus.textContent = 'Connexion Firebase impossible';
      showToast(getFirebaseErrorMessage(error), true);
    });
}
