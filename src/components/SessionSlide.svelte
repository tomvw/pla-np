<script>
  import fallback1 from "../assets/art/fallback1.png";
  import fallback1Blur from "../assets/art/fallback1_blur.png";
  import fallback2 from "../assets/art/fallback2.png";
  import fallback2Blur from "../assets/art/fallback2_blur.png";
  import fallback3 from "../assets/art/fallback3.png";
  import fallback3Blur from "../assets/art/fallback3_blur.png";
  import { smoothImage, marquee } from "../lib/playerActions.js";
  import {
    format,
     getClientInfoParts,
    getMediaInfoParts,
    getProgressPercent,
  } from "../lib/playerDisplay.js";
  import { fromAction } from "svelte/attachments";
  import SessionOverlay from "./SessionOverlay.svelte";

  let {
    session,
    isActive,
    lowPowerMode,
    pageVisible,
    renderedArtist,
    textOverlay = null,
    showProgress,
    showMediaInfo,
    showClientInfo,
    showUsername,
  } = $props();

  const mediaInfo = $derived(getMediaInfoParts(session));
  const clientInfo = $derived(getClientInfoParts(session, showUsername));
  const fallbackArtworks = [fallback1, fallback2, fallback3];
  const blurredFallbackArtworks = [fallback1Blur, fallback2Blur, fallback3Blur];
  const fallbackIndex = Math.floor(Math.random() * fallbackArtworks.length);
  const fallbackArtwork = fallbackArtworks[fallbackIndex];
  const blurredFallbackArtwork = blurredFallbackArtworks[fallbackIndex];
  const overlayMatches =
    $derived(textOverlay && session.identityKey === textOverlay.identityKey);
</script>

<div class={`fade-slide ${isActive ? "visible" : ""}`}>
  <div
    class="bg"
    {@attach fromAction(smoothImage, () => ({
      src: lowPowerMode ? null : session.art,
      fallbackSrc: lowPowerMode ? blurredFallbackArtwork : fallbackArtwork,
      isBg: true,
      lowPowerMode,
    }))}
  ></div>

  <div class="player">
    <div class="art-container">
      <img
        class="art"
        alt="Album Art"
        {@attach fromAction(smoothImage, () => ({
          src: session.art,
          fallbackSrc: fallbackArtwork,
          lowPowerMode,
        }))}
      />
    </div>

    <div class="info">
      <div
        class="title"
        {@attach fromAction(marquee, () => ({ lowPowerMode, pageVisible }))}
      ><span>{session.title}</span></div>
      <div
        class="artist"
        {@attach fromAction(marquee, () => ({ lowPowerMode, pageVisible }))}
      >
        <span>{renderedArtist}</span>
      </div>
      <div
        class="album"
        {@attach fromAction(marquee, () => ({ lowPowerMode, pageVisible }))}
      >
        <span>{session.album}{#if session.year}{" "}({session.year}){/if}</span>
      </div>

      <div class="meta-stack">
        {#if showProgress}
          <div class="progress-block">
            <div class="time time-start">
              {format(session.localOffset)}
            </div>
            <div
              class="progress-track"
              role="progressbar"
              aria-label="Track progress"
              aria-valuemin="0"
              aria-valuemax={session.duration}
              aria-valuenow={session.localOffset}
            >
              <div
                class="progress-fill"
                style={`width: ${getProgressPercent(session)}%;`}
              >
                <div class="progress-cap"></div>
              </div>
            </div>
            <div class="time time-end">
              {format(session.duration)}
            </div>
          </div>
        {/if}
        {#if showMediaInfo}
          <div class="badge-row mediainfo">
            {#if mediaInfo.codec}
              <span class="info-badge codec-badge">{mediaInfo.codec}</span>
            {/if}
            {#each mediaInfo.badges as badge}
              <span class="info-badge meta-badge">{badge}</span>
            {/each}
          </div>
        {/if}
        {#if showClientInfo && showMediaInfo}
          <div class="badge-row client">
            {#each clientInfo.badges as badge}
              <span class="info-badge meta-badge">{badge}</span>
            {/each}
          </div>
        {:else if showClientInfo && !showMediaInfo}
          <div class="badge-row client-nomediainfo">
            {#each clientInfo.badges as badge}
              <span class="info-badge meta-badge">{badge}</span>
            {/each}
          </div>
        {/if}
      </div>

      {#if overlayMatches && isActive}
        <SessionOverlay
          overlay={textOverlay}
          showProgress={showProgress}
          showMediaInfo={showMediaInfo}
          showClientInfo={showClientInfo}
          showUsername={showUsername}
        />
      {/if}
    </div>
  </div>
</div>
