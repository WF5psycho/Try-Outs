// Scenery that stands in the world but cannot be broken: the statue in the
// town square. It is a generated model, with a simple collider so the player
// walks around it and spells land on it.
import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const STATUE_MODEL = new URL('../assets/models/statue.glb', import.meta.url).href;

/**
 * @param {THREE.Scene} scene
 * @param {RAPIER.World} world physics world to add the collider to
 * @param {{x:number, z:number}} at where it stands
 * @param {number} height metres tall
 */
export function addStatue(scene, world, at, height = 5.5) {
  new GLTFLoader().load(STATUE_MODEL, (gltf) => {
    // The collider is added only once there is a statue to see: if the model
    // cannot be loaded, the square is simply empty rather than blocked by nothing.
    const body = world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(at.x, height / 2, at.z));
    world.createCollider(RAPIER.ColliderDesc.cylinder(height / 2, height * 0.2), body);

    const model = gltf.scene;
    // The model is about one unit tall and centred on its middle: scale it up and stand it on the ground.
    const bounds = new THREE.Box3().setFromObject(model);
    const scale = height / (bounds.max.y - bounds.min.y);
    model.scale.setScalar(scale);
    model.position.set(at.x, -bounds.min.y * scale, at.z);
    model.traverse((node) => {
      if (!node.isMesh) return;
      node.castShadow = node.receiveShadow = true;
    });
    scene.add(model);
  }, undefined, (error) => console.warn('Statue model failed to load.', error));
}
