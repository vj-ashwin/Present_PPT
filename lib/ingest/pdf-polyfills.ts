import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

/**
 * Node/serverless runtimes do not provide the browser geometry classes that
 * pdf.js references at module initialization. Installing lightweight pure-JS
 * stubs avoids requiring native canvas binaries during PDF text extraction.
 */

const PDF_WORKER_MODULE = "pdfjs-dist/legacy/build/pdf.worker.mjs";

interface Matrix2D {
  a: number;
  b: number;
  c: number;
  d: number;
  e: number;
  f: number;
}

const IDENTITY_MATRIX: Matrix2D = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };

function numericValue(value: unknown, fallback = 0): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function arrayNumbers(value: unknown): number[] | null {
  if (Array.isArray(value)) {
    return value.map((item) => numericValue(item));
  }

  if (ArrayBuffer.isView(value)) {
    const view = value as unknown as ArrayLike<unknown>;
    const numbers: number[] = [];
    for (let index = 0; index < view.length; index += 1) {
      numbers.push(numericValue(view[index]));
    }
    return numbers;
  }

  return null;
}

function matrixFrom(value: unknown): Matrix2D {
  if (value === undefined || value === null) {
    return { ...IDENTITY_MATRIX };
  }

  const numbers = arrayNumbers(value);
  if (numbers) {
    if (numbers.length === 16) {
      return {
        a: numbers[0],
        b: numbers[1],
        c: numbers[4],
        d: numbers[5],
        e: numbers[12],
        f: numbers[13],
      };
    }

    if (numbers.length >= 6) {
      return {
        a: numbers[0],
        b: numbers[1],
        c: numbers[2],
        d: numbers[3],
        e: numbers[4],
        f: numbers[5],
      };
    }
  }

  if (typeof value === "object") {
    const candidate = value as Record<string, unknown>;
    if (
      typeof candidate.a === "number" ||
      typeof candidate.b === "number" ||
      typeof candidate.c === "number" ||
      typeof candidate.d === "number" ||
      typeof candidate.e === "number" ||
      typeof candidate.f === "number"
    ) {
      return {
        a: numericValue(candidate.a, 1),
        b: numericValue(candidate.b),
        c: numericValue(candidate.c),
        d: numericValue(candidate.d, 1),
        e: numericValue(candidate.e),
        f: numericValue(candidate.f),
      };
    }
  }

  return { ...IDENTITY_MATRIX };
}

function multiplyMatrices(left: Matrix2D, right: Matrix2D): Matrix2D {
  return {
    a: left.a * right.a + left.c * right.b,
    b: left.b * right.a + left.d * right.b,
    c: left.a * right.c + left.c * right.d,
    d: left.b * right.c + left.d * right.d,
    e: left.a * right.e + left.c * right.f + left.e,
    f: left.b * right.e + left.d * right.f + left.f,
  };
}

class PolyfillDOMMatrix {
  a: number;
  b: number;
  c: number;
  d: number;
  e: number;
  f: number;

  constructor(init?: unknown) {
    const matrix = matrixFrom(init);
    this.a = matrix.a;
    this.b = matrix.b;
    this.c = matrix.c;
    this.d = matrix.d;
    this.e = matrix.e;
    this.f = matrix.f;
  }

  get is2D(): boolean {
    return true;
  }

  get isIdentity(): boolean {
    return (
      this.a === 1 &&
      this.b === 0 &&
      this.c === 0 &&
      this.d === 1 &&
      this.e === 0 &&
      this.f === 0
    );
  }

  clone(): PolyfillDOMMatrix {
    return new PolyfillDOMMatrix(this);
  }

  multiply(other: unknown): PolyfillDOMMatrix {
    return this.clone().multiplySelf(other);
  }

  multiplySelf(other: unknown): this {
    const result = multiplyMatrices(this, matrixFrom(other));
    this.a = result.a;
    this.b = result.b;
    this.c = result.c;
    this.d = result.d;
    this.e = result.e;
    this.f = result.f;
    return this;
  }

  preMultiplySelf(other: unknown): this {
    const result = multiplyMatrices(matrixFrom(other), this);
    this.a = result.a;
    this.b = result.b;
    this.c = result.c;
    this.d = result.d;
    this.e = result.e;
    this.f = result.f;
    return this;
  }

  inverse(): PolyfillDOMMatrix {
    return this.clone().invertSelf();
  }

  invertSelf(): this {
    const { a, b, c, d, e, f } = this;
    const determinant = a * d - b * c;

    if (!Number.isFinite(determinant) || determinant === 0) {
      this.a = NaN;
      this.b = NaN;
      this.c = NaN;
      this.d = NaN;
      this.e = NaN;
      this.f = NaN;
      return this;
    }

    this.a = d / determinant;
    this.b = -b / determinant;
    this.c = -c / determinant;
    this.d = a / determinant;
    this.e = (c * f - d * e) / determinant;
    this.f = (b * e - a * f) / determinant;
    return this;
  }

  translate(tx = 0, ty = 0): PolyfillDOMMatrix {
    return this.clone().translateSelf(tx, ty);
  }

  translateSelf(tx = 0, ty = 0): this {
    this.e += this.a * tx + this.c * ty;
    this.f += this.b * tx + this.d * ty;
    return this;
  }

  scale(scaleX = 1, scaleY = scaleX): PolyfillDOMMatrix {
    return this.clone().scaleSelf(scaleX, scaleY);
  }

  scaleSelf(scaleX = 1, scaleY = scaleX): this {
    this.a *= scaleX;
    this.b *= scaleX;
    this.c *= scaleY;
    this.d *= scaleY;
    return this;
  }

  transformPoint(point: {
    x?: number;
    y?: number;
    z?: number;
    w?: number;
  }): { x: number; y: number; z: number; w: number } {
    const x = numericValue(point?.x);
    const y = numericValue(point?.y);
    return {
      x: this.a * x + this.c * y + this.e,
      y: this.b * x + this.d * y + this.f,
      z: numericValue(point?.z),
      w: numericValue(point?.w, 1),
    };
  }

  toString(): string {
    return `matrix(${this.a}, ${this.b}, ${this.c}, ${this.d}, ${this.e}, ${this.f})`;
  }
}

class PolyfillImageData {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8ClampedArray;

  constructor(
    widthOrData: number | Uint8ClampedArray,
    heightOrWidth?: number,
    height?: number,
  ) {
    if (typeof widthOrData === "number") {
      this.width = Math.max(0, Math.floor(widthOrData));
      this.height = Math.max(0, Math.floor(heightOrWidth ?? 0));
      this.data = new Uint8ClampedArray(this.width * this.height * 4);
      return;
    }

    const pixelWidth = Math.max(0, Math.floor(heightOrWidth ?? 0));
    const pixelHeight = Math.max(
      0,
      Math.floor(height ?? (pixelWidth > 0 ? widthOrData.length / (pixelWidth * 4) : 0)),
    );
    this.width = pixelWidth;
    this.height = pixelHeight;
    this.data = new Uint8ClampedArray(widthOrData);
  }
}

class PolyfillPath2D {
  readonly commands: unknown[][] = [];

  constructor(path?: unknown) {
    if (path !== undefined) {
      this.commands.push(["init", path]);
    }
  }

  addPath(path: unknown, transform?: unknown): void {
    this.commands.push(["addPath", path, transform]);
  }

  closePath(): void {
    this.commands.push(["closePath"]);
  }

  moveTo(x: number, y: number): void {
    this.commands.push(["moveTo", x, y]);
  }

  lineTo(x: number, y: number): void {
    this.commands.push(["lineTo", x, y]);
  }

  bezierCurveTo(
    cp1x: number,
    cp1y: number,
    cp2x: number,
    cp2y: number,
    x: number,
    y: number,
  ): void {
    this.commands.push(["bezierCurveTo", cp1x, cp1y, cp2x, cp2y, x, y]);
  }

  quadraticCurveTo(cpx: number, cpy: number, x: number, y: number): void {
    this.commands.push(["quadraticCurveTo", cpx, cpy, x, y]);
  }

  arc(
    x: number,
    y: number,
    radius: number,
    startAngle: number,
    endAngle: number,
    counterclockwise?: boolean,
  ): void {
    this.commands.push([
      "arc",
      x,
      y,
      radius,
      startAngle,
      endAngle,
      counterclockwise,
    ]);
  }

  arcTo(x1: number, y1: number, x2: number, y2: number, radius: number): void {
    this.commands.push(["arcTo", x1, y1, x2, y2, radius]);
  }

  ellipse(
    x: number,
    y: number,
    radiusX: number,
    radiusY: number,
    rotation: number,
    startAngle: number,
    endAngle: number,
    counterclockwise?: boolean,
  ): void {
    this.commands.push([
      "ellipse",
      x,
      y,
      radiusX,
      radiusY,
      rotation,
      startAngle,
      endAngle,
      counterclockwise,
    ]);
  }

  rect(x: number, y: number, width: number, height: number): void {
    this.commands.push(["rect", x, y, width, height]);
  }

  roundRect(
    x: number,
    y: number,
    width: number,
    height: number,
    radii?: unknown,
  ): void {
    this.commands.push(["roundRect", x, y, width, height, radii]);
  }
}

export function ensurePdfGlobals(): void {
  if (typeof globalThis.DOMMatrix === "undefined") {
    Object.defineProperty(globalThis, "DOMMatrix", {
      value: PolyfillDOMMatrix,
      configurable: true,
      writable: true,
    });
  }

  if (typeof globalThis.ImageData === "undefined") {
    Object.defineProperty(globalThis, "ImageData", {
      value: PolyfillImageData,
      configurable: true,
      writable: true,
    });
  }

  if (typeof globalThis.Path2D === "undefined") {
    Object.defineProperty(globalThis, "Path2D", {
      value: PolyfillPath2D,
      configurable: true,
      writable: true,
    });
  }
}

/**
 * Resolve pdf.js's worker to an absolute file URL. In serverless bundles the
 * worker is not beside the compiled pdf.mjs module, so pdf.js's default
 * relative "./pdf.worker.mjs" specifier fails even when the file is traced.
 */
export function resolvePdfWorkerSrc(): string {
  const nodeRequire = createRequire(import.meta.url);
  // Turbopack intercepts `require.resolve(...)` calls at build time and either
  // bundles the target or replaces it with a static "module not found" throw.
  // Read the method through Reflect so Node resolves the external worker file
  // at runtime instead of the bundler trying to inline it.
  const resolveModule = Reflect.get(nodeRequire, "resolve") as (
    moduleId: string,
  ) => string;
  const workerPath = resolveModule.call(nodeRequire, PDF_WORKER_MODULE);
  return pathToFileURL(workerPath).href;
}

export function configurePdfWorker(pdfjs: {
  GlobalWorkerOptions: { workerSrc: string };
}): string {
  const workerSrc = resolvePdfWorkerSrc();
  pdfjs.GlobalWorkerOptions.workerSrc = workerSrc;
  return workerSrc;
}
