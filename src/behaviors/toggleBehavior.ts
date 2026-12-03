import Behavior from "../engine/prototypes/behavior";
import type GameObject from "../engine/prototypes/gameObject";

/**
 * This behavior allows composing a child behavior to only be applied when the toggle is enabled.
 */
export default class ToggleBehavior extends Behavior {
  /** The child behavior to be applied when the input is checked. */
  private childBehavior: Behavior;
  /** THe name of the toggle. */
  public readonly name: string;
  /** The state of the toggle. */
  public isEnabled: boolean;
  /**
   * Creates a new SelectionBehavior instance.
   *
   * @param childBehavior The child behavior to be applied when the input is checked.
   * @param name The name of the toggle.
   * @param isEnabled The initial state of the toggle.
   */
  constructor(childBehavior: Behavior, name: string, isEnabled: boolean) {
    super();
    this.childBehavior = childBehavior;
    this.name = name;
    this.isEnabled = isEnabled;
  }

  public apply(gameObject: GameObject, deltaTime: number): void {
    if (this.isEnabled) {
      this.childBehavior.apply(gameObject, deltaTime);
    }
    this.childBehavior.clean();
  }

  public clean(): void {}
}
