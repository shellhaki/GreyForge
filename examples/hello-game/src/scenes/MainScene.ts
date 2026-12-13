import Phaser from "phaser";

const PLAYER_SIZE = 28;
const PLAYER_SPEED = 240;
const DOT_RADIUS = 8;
const COLLECT_RADIUS = 26;
const DOT_POSITIONS: [number, number][] = [
  [120, 120],
  [680, 120],
  [120, 480],
  [680, 480],
  [400, 120],
  [400, 480],
];

interface Dot {
  x: number;
  y: number;
  collected: boolean;
}

export class MainScene extends Phaser.Scene {
  score = 0;
  playerX = 0;
  playerY = 0;

  private dots: Dot[] = [];
  private graphics?: Phaser.GameObjects.Graphics;
  private scoreText?: Phaser.GameObjects.Text;
  private cursors?: Phaser.Types.Input.Keyboard.CursorKeys;
  private moveKeys?: Record<string, Phaser.Input.Keyboard.Key>;

  constructor() {
    super({ key: "main" });
  }

  create(): void {
    this.playerX = this.scale.width / 2;
    this.playerY = this.scale.height / 2;
    this.dots = DOT_POSITIONS.map(([x, y]) => ({ x, y, collected: false }));
    this.cameras.main.setBackgroundColor("#0f1420");
    this.graphics = this.add.graphics();
    this.scoreText = this.add.text(12, 10, "Score: 0", { color: "#ffffff", fontSize: "20px" });
    const keyboard = this.input.keyboard;
    if (!keyboard) {
      throw new Error("Keyboard input is unavailable.");
    }
    this.cursors = keyboard.createCursorKeys();
    this.moveKeys = keyboard.addKeys("W,A,S,D") as Record<string, Phaser.Input.Keyboard.Key>;
    this.redraw();
  }

  update(_time: number, delta: number): void {
    const step = (PLAYER_SPEED * delta) / 1000;
    let dx = 0;
    let dy = 0;
    if (this.isDown("left")) {
      dx -= 1;
    }
    if (this.isDown("right")) {
      dx += 1;
    }
    if (this.isDown("up")) {
      dy -= 1;
    }
    if (this.isDown("down")) {
      dy += 1;
    }
    if (dx !== 0 && dy !== 0) {
      dx *= Math.SQRT1_2;
      dy *= Math.SQRT1_2;
    }
    const half = PLAYER_SIZE / 2;
    this.playerX = Phaser.Math.Clamp(this.playerX + dx * step, half, this.scale.width - half);
    this.playerY = Phaser.Math.Clamp(this.playerY + dy * step, half, this.scale.height - half);
    this.collectDots();
    this.redraw();
  }

  private isDown(direction: "up" | "down" | "left" | "right"): boolean {
    const cursors = this.cursors;
    const keys = this.moveKeys;
    if (!cursors || !keys) {
      return false;
    }
    switch (direction) {
      case "up":
        return cursors.up.isDown || (keys.W?.isDown ?? false);
      case "down":
        return cursors.down.isDown || (keys.S?.isDown ?? false);
      case "left":
        return cursors.left.isDown || (keys.A?.isDown ?? false);
      case "right":
        return cursors.right.isDown || (keys.D?.isDown ?? false);
    }
  }

  private collectDots(): void {
    for (const dot of this.dots) {
      if (dot.collected) {
        continue;
      }
      const dx = dot.x - this.playerX;
      const dy = dot.y - this.playerY;
      if (dx * dx + dy * dy < COLLECT_RADIUS * COLLECT_RADIUS) {
        dot.collected = true;
        this.score += 1;
        this.scoreText?.setText(`Score: ${this.score}`);
      }
    }
  }

  private redraw(): void {
    const graphics = this.graphics;
    if (!graphics) {
      return;
    }
    graphics.clear();
    graphics.fillStyle(0x35d0ff, 1);
    graphics.fillRect(this.playerX - PLAYER_SIZE / 2, this.playerY - PLAYER_SIZE / 2, PLAYER_SIZE, PLAYER_SIZE);
    graphics.fillStyle(0xffd23f, 1);
    for (const dot of this.dots) {
      if (!dot.collected) {
        graphics.fillCircle(dot.x, dot.y, DOT_RADIUS);
      }
    }
  }
}
