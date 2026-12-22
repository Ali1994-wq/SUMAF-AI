alter table sumaf_ai.android_build_jobs
  drop constraint if exists android_build_jobs_framework_check;
alter table sumaf_ai.android_build_jobs
  add constraint android_build_jobs_framework_check
  check (framework in ('auto','flutter','native-gradle','react-native','capacitor'));
