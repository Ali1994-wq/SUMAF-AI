type WorkerRequest = { requestId: number; type: "transcribe"; audio: Float32Array; language?: string };
type PipelineLike = (audio: Float32Array, options?: Record<string, unknown>) => Promise<{ text?: string }>;

type WorkerScope = { postMessage(message: unknown): void; addEventListener(type: "message", listener: (event: MessageEvent<WorkerRequest>) => void): void };
const scope = self as unknown as WorkerScope;
let transcriberPromise: Promise<PipelineLike> | null = null;
const TRANSFORMERS_MODULE_URL = "https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.3.2";
let transformersModulePromise: Promise<{env:any;pipeline:(task:string,model:string,options:Record<string,unknown>)=>Promise<PipelineLike>}> | null = null;
async function loadTransformersModule(){if(!transformersModulePromise)transformersModulePromise=import(/* @vite-ignore */ TRANSFORMERS_MODULE_URL) as Promise<{env:any;pipeline:(task:string,model:string,options:Record<string,unknown>)=>Promise<PipelineLike>}>;return transformersModulePromise;}

async function loadTranscriber(requestId: number): Promise<PipelineLike> {
  if (transcriberPromise) return transcriberPromise;
  const { env, pipeline } = await loadTransformersModule();
  env.useBrowserCache = true;
  env.allowRemoteModels = true;
  const report = (info: any) => {
    if (info?.status === "progress" || info?.status === "progress_total") {
      const percent = typeof info.progress === "number" ? Math.round(info.progress) : null;
      scope.postMessage({ requestId, type: "progress", message: percent === null ? "جارٍ تنزيل ملفات نموذج Whisper المفتوح…" : "تحميل نموذج Whisper: " + percent + "%" });
    }
  };
  transcriberPromise = (async () => {
    const hasWebGPU = typeof navigator !== "undefined" && "gpu" in navigator;
    if (hasWebGPU) {
      try {
        scope.postMessage({ requestId, type: "progress", message: "تهيئة Whisper باستخدام WebGPU…" });
        return await pipeline("automatic-speech-recognition", "Xenova/whisper-tiny", { device: "webgpu", dtype: "fp16", revision: "00ead4754424f1696e396b7d9165a4aaef45187a", progress_callback: report }) as unknown as PipelineLike;
      } catch {
        scope.postMessage({ requestId, type: "progress", message: "التحويل إلى تشغيل WASM محلياً…" });
      }
    }
    return await pipeline("automatic-speech-recognition", "Xenova/whisper-tiny", { device: "wasm", dtype: "q8", revision: "00ead4754424f1696e396b7d9165a4aaef45187a", progress_callback: report }) as unknown as PipelineLike;
  })().catch(error => {
    transcriberPromise = null;
    throw error;
  });
  return transcriberPromise;
}

scope.addEventListener("message", async (event: MessageEvent<WorkerRequest>) => {
  const request = event.data;
  if (!request || request.type !== "transcribe" || !(request.audio instanceof Float32Array)) return;
  try {
    const transcriber = await loadTranscriber(request.requestId);
    scope.postMessage({ requestId: request.requestId, type: "progress", message: "Whisper يتعرف على الكلام محلياً…" });
    const output = await transcriber(request.audio, { language: request.language || "arabic", task: "transcribe", chunk_length_s: 30, stride_length_s: 5 });
    scope.postMessage({ requestId: request.requestId, type: "result", text: output?.text || "" });
  } catch (error) {
    scope.postMessage({ requestId: request.requestId, type: "error", message: error instanceof Error ? error.message : "VOICE_TRANSCRIPTION_FAILED" });
  }
});
