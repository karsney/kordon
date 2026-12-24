import { useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { open as shellOpen } from "@tauri-apps/plugin-shell";
import { I18nProvider, resolveLocale, translate } from "./i18n";
import { captureHotkeyBinding } from "./lib/hotkeyCapture";
import { loadLayoutWidths, saveLayoutWidths, type LayoutWidths } from "./lib/storage";
import { useKordonSession } from "./hooks/useKordonSession";
import { useAppUpdate, type UpdateCheckStatus } from "./hooks/useAppUpdate";
import { useChannelDeleteFlow } from "./hooks/useChannelDeleteFlow";
import { useChannelPinPrompt } from "./hooks/useChannelPinPrompt";
import { useChannelMutes } from "./hooks/useChannelMutes";
import { useDirectMessages } from "./hooks/useDirectMessages";
import { useVoiceMusic } from "./hooks/useVoiceMusic";
import { VoiceMusicEngine } from "./components/VoiceMusicEngine";
import { VoiceMusicDrawer } from "./components/VoiceMusicDrawer"; import { MusicHomeView } from "./components/MusicHomeView";
import { GlobalInputContextMenu } from "./components/GlobalInputContextMenu"; import { Titlebar } from "./components/Titlebar";
import { PendingRejoinCard, WelcomeScreen } from "./components/WelcomeScreen"; import { ServerRail } from "./components/ServerRail";
import { ChannelSidebar } from "./components/ChannelSidebar"; import { TextChannelView } from "./components/TextChannelView";
import { VoiceStageView } from "./components/VoiceStageView"; import { VoiceSideChat } from "./components/VoiceSideChat";
import { UpdateBanner } from "./components/UpdateBanner"; import { AppConfirmDialogs, type KickConfirmTarget } from "./components/AppConfirmDialogs";
import { type LeaveServerTarget } from "./components/LeaveServerDialog"; import { ResizeHandle } from "./components/ResizeHandle";
import { ScreenShareModal } from "./components/ScreenShareModal";
import { SettingsModal } from "./components/SettingsModal";
import { ServerSetupGuideModal } from "./components/ServerSetupGuideModal";
import { MemberListSidebar } from "./components/MemberListSidebar";
import { ServerUnreachableState } from "./components/ServerUnreachableState";
import { ErrorToastBanner } from "./components/ErrorToastBanner";
import { KordonToaster } from "./components/KordonToaster";
import { QuickSwitcherModal } from "./components/QuickSwitcherModal";

const isTauriEnv =
  typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

export default function App() {
  const session = useKordonSession();
  const [shareModalOpen, setShareModalOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [serverGuideOpen, setServerGuideOpen] = useState(false);
  const [quickSwitcherOpen, setQuickSwitcherOpen] = useState(false);
  const [leaveConfirmTarget, setLeaveConfirmTarget] = useState<LeaveServerTarget | null>(null);
  const [kickConfirmTarget, setKickConfirmTarget] = useState<KickConfirmTarget | null>(null);
  const [deleteMessageConfirmId, setDeleteMessageConfirmId] = useState<string | null>(null);
  const [showMembers, setShowMembers] = useState(true);
  const [showVoiceChat, setShowVoiceChat] = useState(false);
  const [showMusicPanel, setShowMusicPanel] = useState(false);
  const [musicHomeMode, setMusicHomeMode] = useState(false);
  const activeRoomServerUrl = session.savedRooms.find((r) => r.roomId === session.room?.roomId)?.serverUrl || session.settings.serverUrl;
  const voiceMusic = useVoiceMusic({ room: session.room, channelId: session.you?.channelId ?? null, currentClientId: session.you?.clientId ?? null, currentNickname: session.profile?.nickname ?? null, serverUrl: activeRoomServerUrl, sendSignalMessage: session.sendSignalMessage });
  const [layoutWidths, setLayoutWidths] = useState<LayoutWidths>(() => loadLayoutWidths());
  const layoutRef = useRef(layoutWidths);
  layoutRef.current = layoutWidths;
  const clampWidth = (key: keyof LayoutWidths, dx: number, min: number, max: number) =>
    setLayoutWidths((prev) => ({
      ...prev,
      [key]: Math.max(min, Math.min(max, prev[key] + dx)),
    }));
  const appUpdate = useAppUpdate(isTauriEnv);
  const channelDelete = useChannelDeleteFlow(session.room?.channels, session.sendSignalMessage);
  const { mutedChannelIds, toggleChannelMute } = useChannelMutes(session.room?.roomId ?? null);
  const {
    dmMode, dmUnreadCount, openDmIds, openDmChannel, openDmWithPeer, openDmHome, exitDmMode,
    activeDmPeer, activeDmChannel,
  } = useDirectMessages({
    room: session.room, myClientId: session.profile?.clientId, activeView: session.activeView,
    unreadByChannel: session.unreadByChannel, setActiveView: session.setActiveView,
  });
  const firstTextId = session.room?.channels.find((c) => c.kind === "text")?.id;
  const serverRailMentions = useMemo(() => {
    if (!session.room || dmUnreadCount <= 0) return session.serverMentionCounts;
    const rid = session.room.roomId;
    const raw = session.serverMentionCounts[rid] ?? 0;
    const adjusted = Math.max(0, raw - dmUnreadCount);
    return { ...session.serverMentionCounts, [rid]: adjusted };
  }, [session.room, session.serverMentionCounts, dmUnreadCount]);
  const channelPin = useChannelPinPrompt({
    channels: session.room?.channels,
    clearError: session.clearChannelPinError,
    unlockChannel: session.unlockChannel,
  });

  const handleCaptureHotkey = () => captureHotkeyBinding(isTauriEnv);

  const handleCheckUpdates = (): Promise<UpdateCheckStatus> => appUpdate.checkNow();

  const handleOpenExternalUrl = (url: string) => {
    if (isTauriEnv) {
      void shellOpen(url).catch(() => {});
    } else {
      window.open(url, "_blank", "noopener,noreferrer");
    }
  };

  const activeTextChannel = useMemo(() => {
    if (!session.room) return null;
    if (activeDmChannel) return activeDmChannel;
    return session.room.channels.find((c) => c.kind === "text" && c.id === session.activeView.channelId)
      || session.room.channels.find((c) => c.kind === "text") || null;
  }, [session.room, session.activeView.channelId, activeDmChannel]);

  const activeVoiceChannel = useMemo(() => {
    if (!session.room) return null;
    return (
      session.room.channels.find(
        (c) => c.kind === "voice" && c.id === session.activeView.channelId
      ) || null
    );
  }, [session.room, session.activeView.channelId]);

  const voiceChannelPeers = useMemo(() => {
    if (!session.room || !activeVoiceChannel) return [];
    return session.room.peers.filter((p) => p.channelId === activeVoiceChannel.id);
  }, [session.room, activeVoiceChannel]);

  const openLeaveConfirm = (roomId: string) => {
    const activeMatch = session.room?.roomId === roomId ? session.room : null;
    const savedMatch = session.savedRooms.find((r) => r.roomId === roomId);
    const isLastMember = Boolean(
      activeMatch && (activeMatch.members?.length ?? activeMatch.peers.length) <= 1
    );
    setLeaveConfirmTarget({ roomId, name: activeMatch?.name ?? savedMatch?.name ?? "", isLastMember });
  };

  const requestKickPeer = (targetPeerId: string) => {
    const peer = session.room?.peers.find((p) => p.clientId === targetPeerId);
    const member = session.room?.members?.find((m) => m.clientId === targetPeerId);
    setKickConfirmTarget({ clientId: targetPeerId, nickname: peer?.nickname ?? member?.nickname ?? "" });
  };

  const showWelcome =
    !session.profile || (!session.room && session.savedRooms.length === 0);
  const canOpenQuickSwitcher =
    !showWelcome && !shareModalOpen && !settingsOpen && !serverGuideOpen &&
    !channelDelete.target && !channelPin.request && !session.pinPrompt &&
    !leaveConfirmTarget && !kickConfirmTarget && !deleteMessageConfirmId;
  const locale = resolveLocale(session.settings.language ?? "auto");

  const titlebarContext = useMemo(() => {
    if (!session.room) return null;
    if (session.activeView.kind === "voice" && activeVoiceChannel) {
      return `${session.room.name} · ${activeVoiceChannel.name}`;
    }
    if (activeDmPeer) return `${session.room.name} · @${activeDmPeer.nickname}`;
    if (activeTextChannel) return `${session.room.name} · #${activeTextChannel.name}`;
    return session.room.name;
  }, [session.room, session.activeView.kind, activeVoiceChannel, activeTextChannel, activeDmPeer]);

  return (
    <I18nProvider
      preference={session.settings.language ?? "auto"}
      onChangePreference={(language) =>
        session.updateAppSettings({ ...session.settings, language })
      }
    >
      <div className="flex h-screen w-screen flex-col overflow-hidden bg-[#111214]">
        <Titlebar contextLabel={titlebarContext} />

      <div className="relative flex flex-1 overflow-hidden">
        {showWelcome ? (
          <WelcomeScreen
            profile={session.profile}
            serverUrl={session.settings.serverUrl}
            connecting={session.status === "connecting" && !session.room && !session.pendingRejoin}
            pendingRejoin={session.pendingRejoin}
            onCancelPendingRejoin={session.cancelPendingRejoin}
            onSaveProfile={session.saveUserProfile}
            onCreateRoom={session.createRoom}
            onJoinByCode={session.joinByCode}
            onOpenServerGuide={() => setServerGuideOpen(true)}
            onRestoreBackup={session.restoreBackup}
          />
        ) : (
          <>
            <ServerRail
              rooms={session.savedRooms}
              activeRoomId={session.room?.roomId ?? session.activeRoomId}
              pendingRoomId={session.pendingRoomId}
              mentionCounts={serverRailMentions}
              showBadges={session.settings.showUnreadBadges !== false}
              dmModeActive={dmMode}
              dmUnreadCount={dmUnreadCount}
              onSelectDmHome={session.room ? () => { setMusicHomeMode(false); openDmHome(); } : undefined}
              musicHomeActive={musicHomeMode}
              musicPlaying={Boolean(voiceMusic.activeMusic?.current && voiceMusic.activeMusic.playing)}
              onSelectMusicHome={() => { setMusicHomeMode((v) => !v); setShowMusicPanel(false); }}
              serverNotifications={session.settings.serverNotifications}
              hasServerUrl={Boolean(session.settings.serverUrl)}
              onSelectRoom={(saved) => { setMusicHomeMode(false); exitDmMode(firstTextId); session.selectSavedRoom(saved); }}
              onMoveRoom={session.moveSavedRoom}
              onSetServerNotifications={(roomId, preference) => session.updateAppSettings({
                ...session.settings,
                serverNotifications: { ...session.settings.serverNotifications, [roomId]: preference },
              })}
              onCreateRoom={session.createRoom}
              onJoinByCode={session.joinByCode}
              onOpenServerGuide={() => setServerGuideOpen(true)}
              onOpenSettings={() => setSettingsOpen(true)}
              onLeaveServer={openLeaveConfirm}
            />

            {musicHomeMode ? (
              <MusicHomeView controller={voiceMusic} deafened={Boolean(session.you?.channelId && session.you?.deafened)} />
            ) : session.serverUnreachable ? (
              <ServerUnreachableState
                serverName={session.unreachableServerName}
                onRetry={session.retryConnection}
                onLeaveServer={session.leaveUnreachableServer}
              />
            ) : session.room && session.profile ? (
              <>
                <ChannelSidebar
                  room={session.room}
                  activeServerUrl={session.activeServerUrl}
                  width={layoutWidths.channelWidth}
                  you={session.you}
                  profile={session.profile}
                  status={session.status}
                  pingMs={session.pingMs}
                  voicePingMs={session.voicePingMs}
                  activeView={session.activeView}
                  speakingIds={session.speakingIds}
                  settings={session.settings}
                  peerVolumes={session.peerVolumes}
                  localStreaming={session.localStreaming}
                  localCameraOn={session.localCameraOn}
                  activeCameraPeerIds={session.remoteCameraStreams.map((c) => c.peerId)}
                  unreadByChannel={session.unreadByChannel}
                  mutedChannelIds={mutedChannelIds}
                  rejoinRequests={session.rejoinRequests}
                  onRespondRejoinRequest={session.respondRejoinRequest}
                  onSelectTextChannel={(cid) => { exitDmMode(); session.setActiveView({ kind: "text", channelId: cid }); }}
                  onSelectVoiceChannel={(cid) => { exitDmMode(); void session.selectVoiceChannel(cid); }}
                  onLeaveVoice={() => void session.leaveVoice()}
                  onToggleMute={session.toggleMute}
                  onToggleDeafen={session.toggleDeafen}
                  onToggleNoiseSuppression={() =>
                    session.updateAppSettings({ ...session.settings, noiseSuppression: !session.settings.noiseSuppression })
                  }
                  onToggleCamera={() => void session.toggleCamera()}
                  onOpenShareModal={() => setShareModalOpen(true)}
                  onStopStream={() => void session.stopStream()}
                  onOpenSettings={() => setSettingsOpen(true)}
                  onChangePresenceStatus={session.updatePresenceStatus}
                  onCreateChannel={(name, kind, minRole, pin) => session.sendSignalMessage({ type: "channel-create", name, kind, minRole, pin })}
                  onUpdateChannel={(channelId, name, minRole, pin) => session.sendSignalMessage({ type: "channel-update", channelId, name, minRole, pin })}
                  onDeleteChannel={channelDelete.requestDelete}
                  onUpdateRoomName={(name) => session.sendSignalMessage({ type: "room-update", name })}
                  onUpdateRoomIcon={(iconUrl) => session.sendSignalMessage({ type: "room-update", iconUrl })}
                  onUpdateRoomPin={(pin) => session.sendSignalMessage({ type: "room-update", pin })}
                  onSetMemberRole={(targetClientId, role) => session.sendSignalMessage({ type: "member-set-role", targetClientId, role })}
                  onTransferOwnership={session.transferOwnership}
                  onRequestChannelUnlock={(ch) => channelPin.open(ch)}
                  onMovePeer={(targetPeerId, targetChannelId) => session.sendSignalMessage({ type: "move-peer", targetPeerId, targetChannelId })}
                  onError={(msg) => session.setErrorBanner(msg)}
                  onRotateInvite={() => session.sendSignalMessage({ type: "rotate-invite" })}
                  onLeaveServer={openLeaveConfirm}
                  onKickPeer={requestKickPeer}
                  onDisconnectVoice={(targetPeerId) => session.sendSignalMessage({ type: "voice-disconnect", targetPeerId })}
                  onChangePeerVolume={session.updatePeerVolume} onToggleChannelMute={toggleChannelMute}
                  dmModeActive={dmMode} openDmIds={openDmIds} onOpenDm={openDmWithPeer} onSelectDm={openDmChannel} musicController={voiceMusic} onOpenMusicPanel={(cid) => { exitDmMode(); if (session.you?.channelId !== cid) void session.selectVoiceChannel(cid); else session.setActiveView({ kind: "voice", channelId: cid }); voiceMusic.setPlaybackTarget("room"); setShowVoiceChat(false); setShowMusicPanel(true); }}
                />
                <ResizeHandle
                  onDelta={(dx) => clampWidth("channelWidth", dx, 200, 340)}
                  onCommit={() => saveLayoutWidths(layoutRef.current)}
                />

                {session.activeView.kind === "voice" && activeVoiceChannel ? (
                  <>
                    <VoiceStageView
                      channel={activeVoiceChannel}
                      peers={voiceChannelPeers}
                      you={session.you}
                      speakingIds={session.speakingIds}
                      peerVolumes={session.peerVolumes}
                      localStreaming={session.localStreaming}
                      localStream={session.localStream}
                      localPreviewVisible={session.localPreviewVisible}
                      localViewerCount={session.localViewerCount}
                      localCameraOn={session.localCameraOn}
                      localCameraStream={session.localCameraStream}
                      cameraMirror={session.settings.cameraMirror !== false}
                      remoteCameraStreams={session.remoteCameraStreams}
                      remoteStreams={session.remoteStreams}
                      streamStats={session.streamStats}
                      watchedPeerIds={session.watchedPeerIds}
                      showSideChat={showVoiceChat}
                      showMusicPanel={showMusicPanel}
                      musicPlaying={Boolean(voiceMusic.roomMusic?.current && voiceMusic.roomMusic.playing)}
                      reconnecting={
                        session.status !== "connected" && Boolean(session.you?.channelId)
                      }
                      hasUnreadChat={Boolean(
                        activeTextChannel && session.unreadByChannel[activeTextChannel.id]?.total
                      )}
                      onToggleMute={session.toggleMute}
                      onToggleDeafen={session.toggleDeafen}
                      onToggleCamera={() => void session.toggleCamera()}
                      onOpenShareModal={() => setShareModalOpen(true)}
                      onStopStream={() => void session.stopStream()}
                      onToggleLocalPreview={session.toggleLocalPreview}
                      onLeaveVoice={() => void session.leaveVoice()}
                      onWatchPeer={session.watchPeer}
                      onUnwatchPeer={session.unwatchPeer}
                      onRetryWatch={session.retryWatchPeer}
                      failedPeerIds={session.failedPeerIds}
                      onChangePeerVolume={session.updatePeerVolume}
                      onKickPeer={requestKickPeer}
                      onDisconnectVoice={(targetPeerId) =>
                        session.sendSignalMessage({ type: "voice-disconnect", targetPeerId })
                      }
                      onOpenSettings={() => setSettingsOpen(true)}
                      onToggleSideChat={() => setShowVoiceChat((v) => { if (!v) setShowMusicPanel(false); return !v; })}
                      onToggleMusicPanel={() => setShowMusicPanel((v) => { if (!v) { voiceMusic.setPlaybackTarget("room"); setShowVoiceChat(false); } return !v; })}
                    />
                    {showMusicPanel && !musicHomeMode && (
                      <VoiceMusicDrawer controller={voiceMusic} deafened={Boolean(session.you?.channelId && session.you?.deafened)} onClose={() => setShowMusicPanel(false)} />
                    )}
                    {showVoiceChat && activeTextChannel && (
                      <>
                        <ResizeHandle
                          onDelta={(dx) => clampWidth("voiceChatWidth", -dx, 260, 420)}
                          onCommit={() => saveLayoutWidths(layoutRef.current)}
                        />
                        <VoiceSideChat
                          roomId={session.room.roomId}
                          serverUrl={session.settings.serverUrl}
                          channel={activeTextChannel}
                          channels={session.room.channels}
                          messages={session.room.messages}
                          peers={session.room.peers}
                          members={session.room.members}
                          you={session.you}
                          youNickname={session.profile.nickname}
                          peerVolumes={session.peerVolumes}
                          width={layoutWidths.voiceChatWidth}
                          connected={session.status === "connected"}
                          typingNamesFor={session.getTypingNames}
                          onSendMessage={(channelId, text, imageDataUrl, attachment, replyTo) =>
                            session.sendSignalMessage({ type: "chat-send", channelId, text, imageDataUrl, attachment, replyTo })
                          }
                          onEditMessage={(messageId, text) =>
                            session.sendSignalMessage({ type: "chat-edit", messageId, text })
                          }
                          onDeleteMessage={(messageId) => setDeleteMessageConfirmId(messageId)}
                          onReactMessage={(messageId, emoji) =>
                            session.sendSignalMessage({ type: "chat-react", messageId, emoji })
                          }
                          onTyping={(channelId) =>
                            session.sendSignalMessage({ type: "typing", channelId })
                          }
                          onChangePeerVolume={session.updatePeerVolume}
                          onKickPeer={requestKickPeer}
                          onDisconnectVoice={(targetPeerId) =>
                            session.sendSignalMessage({ type: "voice-disconnect", targetPeerId })
                          }
                          onOpenSettings={() => setSettingsOpen(true)}
                          onOpenExternalUrl={handleOpenExternalUrl}
                          onError={(msg) => session.setErrorBanner(msg)}
                          onChannelRead={session.markChannelRead}
                          onRequestChannelUnlock={(ch, onResolved) =>
                            channelPin.open(ch, { selectView: false, onResolved })
                          }
                          onClose={() => setShowVoiceChat(false)}
                        />
                      </>
                    )}
                  </>
                ) : (
                  activeTextChannel && (
                    <>
                      <TextChannelView
                        roomId={session.room.roomId} serverUrl={session.settings.serverUrl} channel={activeTextChannel} dmPeer={activeDmPeer}
                        messages={session.room.messages} peers={session.room.peers} members={session.room.members} channels={session.room.channels}
                        you={session.you} youNickname={session.profile.nickname} peerVolumes={session.peerVolumes}
                        typingNames={session.getTypingNames(activeTextChannel.id)} showMembers={showMembers} connected={session.status === "connected"}
                        onSendMessage={(text, imageDataUrl, attachment, replyTo) => session.sendSignalMessage({ type: "chat-send", channelId: activeTextChannel.id, text, imageDataUrl, attachment, replyTo })}
                        onEditMessage={(messageId, text) => session.sendSignalMessage({ type: "chat-edit", messageId, text })}
                        onDeleteMessage={(messageId) => setDeleteMessageConfirmId(messageId)}
                        onReactMessage={(messageId, emoji) => session.sendSignalMessage({ type: "chat-react", messageId, emoji })}
                        onTyping={() => session.sendSignalMessage({ type: "typing", channelId: activeTextChannel.id })}
                        onToggleMembers={() => setShowMembers((v) => !v)} onChangePeerVolume={session.updatePeerVolume}
                        onKickPeer={requestKickPeer} onDisconnectVoice={(targetPeerId) => session.sendSignalMessage({ type: "voice-disconnect", targetPeerId })}
                        onSendDirectMessage={openDmWithPeer} onOpenSettings={() => setSettingsOpen(true)} onOpenExternalUrl={handleOpenExternalUrl}
                        onError={(msg) => session.setErrorBanner(msg)}
                      />
                      {showMembers && (
                        <>
                          <ResizeHandle
                            onDelta={(dx) => clampWidth("memberWidth", -dx, 190, 320)}
                            onCommit={() => saveLayoutWidths(layoutRef.current)}
                          />
                          <MemberListSidebar
                            peers={session.room.peers}
                            width={layoutWidths.memberWidth}
                            members={session.room.members}
                            channels={session.room.channels}
                            you={session.you}
                            peerVolumes={session.peerVolumes}
                            onChangePeerVolume={session.updatePeerVolume}
                            onKickPeer={requestKickPeer}
                            onDisconnectVoice={(targetPeerId) =>
                              session.sendSignalMessage({ type: "voice-disconnect", targetPeerId })
                            }
                            onSendDirectMessage={openDmWithPeer}
                            onOpenSettings={() => setSettingsOpen(true)}
                          />
                        </>
                      )}
                    </>
                  )
                )}
              </>
            ) : session.pendingRejoin ? (
              <div className="flex flex-1 items-center justify-center bg-[#1e1f22] p-6">
                <PendingRejoinCard pendingRejoin={session.pendingRejoin} onCancel={session.cancelPendingRejoin} />
              </div>
            ) : (
              <div className="flex flex-1 items-center justify-center bg-[#1e1f22] text-sm text-[#80848e]">
                {session.status === "connecting"
                  ? translate(locale, "common.status.connecting")
                  : translate(locale, "common.status.selectServer")}
              </div>
            )}
          </>
        )}

        <UpdateBanner
          update={appUpdate.update}
          errorVisible={Boolean(session.errorBanner)}
          onDismiss={appUpdate.dismiss}
        />

        <ErrorToastBanner
          message={session.errorBanner}
          bottomOffset={musicHomeMode ? 90 : showMusicPanel ? 68 : 20}
          onRetryMicrophone={() => void session.retryMicrophone()}
          onDismiss={() => session.setErrorBanner(null)}
        />
      </div>

      <ScreenShareModal
        open={shareModalOpen}
        isStreaming={session.localStreaming}
        initialConfig={session.streamConfig}
        onClose={() => setShareModalOpen(false)}
        onStartStream={(cfg) => void session.startStream(cfg)}
      />

      {settingsOpen && session.profile && (
        <SettingsModal
          profile={session.profile}
          settings={session.settings}
          onSaveProfile={session.saveUserProfile}
          onSaveSettings={session.updateAppSettings}
          onCaptureHotkey={handleCaptureHotkey}
          onCheckUpdates={handleCheckUpdates}
          onRestoreBackup={(backup) => {
            session.restoreBackup(backup);
            setSettingsOpen(false);
          }}
          onResetProfile={() => {
            session.resetProfile();
            setSettingsOpen(false);
          }}
          onClose={() => setSettingsOpen(false)}
        />
      )}

      <ServerSetupGuideModal
        open={serverGuideOpen}
        currentServerUrl={session.settings.serverUrl}
        onClose={() => setServerGuideOpen(false)}
        onSaveServerUrl={(url) =>
          session.updateAppSettings({ ...session.settings, serverUrl: url })
        }
        onCreateRoom={(name, url) => {
          session.updateAppSettings({ ...session.settings, serverUrl: url }, { reconnectActiveRoom: false });
          session.createRoom(name, url);
        }}
        onOpenExternalUrl={handleOpenExternalUrl}
      />

      <AppConfirmDialogs
        channelDeleteTarget={channelDelete.target}
        channelDeleteIsOwner={Boolean(session.you?.isOwner)}
        channelDeleteError={channelDelete.error}
        channelDeleteSubmitting={channelDelete.submitting}
        onCancelDeleteChannel={channelDelete.cancel}
        onConfirmDeleteChannel={channelDelete.confirm}
        leaveTarget={leaveConfirmTarget}
        onCloseLeave={() => setLeaveConfirmTarget(null)}
        onConfirmLeave={(roomId) => {
          setLeaveConfirmTarget(null);
          session.leaveServer(roomId);
          toast.success(translate(locale, "modals.leaveServer.leftToast"));
        }}
        kickTarget={session.room ? kickConfirmTarget : null}
        onCloseKick={() => setKickConfirmTarget(null)}
        onConfirmKick={(targetPeerId) => {
          const kickedName = kickConfirmTarget?.nickname;
          setKickConfirmTarget(null);
          session.sendSignalMessage({ type: "kick-peer", targetPeerId });
          if (kickedName) toast.success(translate(locale, "modals.kickMember.kickedToast", { nickname: kickedName }));
        }}
        deleteMessageId={session.room ? deleteMessageConfirmId : null}
        onCloseDeleteMessage={() => setDeleteMessageConfirmId(null)}
        onConfirmDeleteMessage={(messageId) => {
          setDeleteMessageConfirmId(null);
          session.sendSignalMessage({ type: "chat-delete", messageId });
          toast.success(translate(locale, "modals.deleteMessage.deletedToast"));
        }}
        channelPinTarget={channelPin.request?.channel ?? null}
        channelPinError={channelPin.request ? session.channelPinError : null}
        onCancelChannelPin={channelPin.cancel}
        onSubmitChannelPin={channelPin.submit}
        serverPinOpen={Boolean(session.pinPrompt)}
        serverPinRoomLabel={session.pinPrompt?.roomName}
        serverPinError={session.pinPrompt ? session.errorBanner : null}
        onCancelServerPin={session.cancelPinPrompt}
        onSubmitServerPin={session.submitPinPrompt}
      />

      <QuickSwitcherModal
        open={quickSwitcherOpen}
        canOpen={canOpenQuickSwitcher}
        savedRooms={session.savedRooms}
        activeRoomId={session.room?.roomId ?? session.activeRoomId}
        channels={session.room?.channels ?? []}
        activeView={session.activeView}
        isMuted={Boolean(session.you?.muted)}
        onOpenChange={setQuickSwitcherOpen}
        onSelectRoom={(saved) => { exitDmMode(firstTextId); session.selectSavedRoom(saved); }}
        onSelectTextChannel={(cid) => { exitDmMode(); session.setActiveView({ kind: "text", channelId: cid }); }}
        onSelectVoiceChannel={(cid) => { exitDmMode(); void session.selectVoiceChannel(cid); }}
        onRequestChannelUnlock={(ch) => channelPin.open(ch)}
        onOpenSettings={() => setSettingsOpen(true)}
        onToggleMute={session.toggleMute}
        onOpenServerGuide={() => setServerGuideOpen(true)}
      />

      <KordonToaster bottomOffset={musicHomeMode ? 88 : showMusicPanel ? 64 : 16} /><GlobalInputContextMenu />
      <VoiceMusicEngine music={voiceMusic.activeMusic} volume={voiceMusic.volume} muted={Boolean((session.you?.channelId && session.you?.deafened) || voiceMusic.localMuted)} onProgress={voiceMusic.setPlayerProgress} onEmbedError={voiceMusic.setEmbedError} onEnded={voiceMusic.reportEnded} />
      </div>
    </I18nProvider>
  );
}
