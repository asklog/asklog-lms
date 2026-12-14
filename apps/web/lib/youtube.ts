// Loads the YouTube IFrame Player API once per page.

let loading: Promise<typeof YT> | undefined;

export function loadYouTube(): Promise<typeof YT> {
  if (typeof window === "undefined") return new Promise(() => undefined);
  if (window.YT?.Player) return Promise.resolve(window.YT);
  loading ??= new Promise((resolve, reject) => {
    const previous = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      previous?.();
      resolve(window.YT);
    };
    const script = document.createElement("script");
    script.src = "https://www.youtube.com/iframe_api";
    script.async = true;
    script.onerror = () => {
      loading = undefined;
      reject(new Error("The YouTube player did not load."));
    };
    document.head.append(script);
  });
  return loading;
}

declare global {
  interface Window {
    onYouTubeIframeAPIReady?: () => void;
  }
}
