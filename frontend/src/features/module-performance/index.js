export { default as ModulePerformanceNavPage } from './components/ModulePerformanceNavPage';
export { default as ModulePerformanceMonitorPage } from './components/ModulePerformanceMonitorPage';
export {
  MODULE_PERFORMANCE_FLAG,
  HOME_TAKE_PHOTO_OPEN_CAMERA,
} from './domain/modulePerformance.rules';
export { recordHomeTakePhotoOpenCamera } from './services/modulePerformanceApi';
