import Behavior from "../engine/prototypes/behavior";
import type GameObject from "../engine/prototypes/gameObject";

/**
 * This behavior allows composing a child behavior to only be applied when the pickable object is selected.
 */
export default class PickableBehavior extends Behavior {
  /** The child behavior to be applied when the input is checked. */
  private childBehavior: Behavior;
  /** The state of the pickable object. */
  public isEnabled: boolean;
  /**
   * Creates a new SelectionBehavior instance.
   *
   * @param childBehavior The child behavior to be applied when the input is checked.
   * @param isEnabled The initial state of the toggle.
   */
  constructor(childBehavior: Behavior, isEnabled: boolean) {
    super();
    this.childBehavior = childBehavior;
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
