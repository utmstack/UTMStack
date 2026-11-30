import {
  AfterViewInit,
  ChangeDetectorRef,
  Component,
  ElementRef,
  EventEmitter,
  Input,
  OnChanges,
  OnDestroy,
  OnInit,
  Output, SimpleChanges,
  ViewChild
} from '@angular/core';
import {UUID} from 'angular2-uuid';
import {LocalStorageService, SessionStorageService} from 'ngx-webstorage';
import * as SockJS from 'sockjs-client';
import * as Stomp from 'stompjs';
import {SERVER_API_URL, SESSION_AUTH_TOKEN} from '../../../../../app.constants';
import {AccountService} from '../../../../../core/auth/account.service';
import {Account} from '../../../../../core/user/account.model';
import {UtmToastService} from '../../../../alert/utm-toast.service';
import {ITEMS_PER_PAGE} from '../../../../constants/pagination.constants';
import {UtmAgentManagerService} from '../../../../services/agent/utm-agent-manager.service';
import {AgentStatusEnum, AgentType} from '../../../../types/agent/agent.type';
import {IncidentCommandType} from '../../../../types/incident/incident-command.type';
import {escapeAndBreakLine} from '../../../../util/string-util';

@Component({
    standalone: false,
    selector: 'app-utm-agent-console',
    templateUrl: './utm-agent-console.component.html',
    styleUrls: ['./utm-agent-console.component.scss'],
})
export class UtmAgentConsoleComponent implements OnInit, OnChanges, AfterViewInit, OnDestroy {
  @Input() hostname: string;
  @Input() websocketCommand: IncidentCommandType;
  @Input() template: 'on-demand' | 'default' = 'default';
  @Output() close = new EventEmitter<boolean>();
  @ViewChild('contentWrapper', {static: false, read: ElementRef}) contentWrapper!: ElementRef;
  @ViewChild('commandInput', {static: false}) commandInput: ElementRef;
  @ViewChild('passwordInput', {static: false}) passwordInput: ElementRef;
  account: Account;
  commandInProgress = false;
  private token: string;
  command = '';
  messages: string[] = [];
  commandHistory: string[] = [];
  private stompClient: any = null;
  private stompSubscription: any = null;
  private reconnectTimer: any = null;
  private sessionGeneration = 0;
  private destroyed = false;
  serverUrl = SERVER_API_URL;
  agentStatusEnum = AgentStatusEnum;
  consoleSignal: string;
  agent: AgentType;
  connectionError = false;
  authorize = false;
  pass: string;

  constructor(private localStorage: LocalStorageService,
              private agentManagerService: UtmAgentManagerService,
              private accountService: AccountService,
              private toast: UtmToastService,
              private sessionStorage: SessionStorageService,
              private cdr: ChangeDetectorRef) {
  }

  scrollToBottom() {
    console.log('scrollToBottom');
    setTimeout(() => {
      if (this.contentWrapper && this.contentWrapper.nativeElement) {
        const element = this.contentWrapper.nativeElement as HTMLElement;
        element.scrollTop = element.scrollHeight;
        console.log('Scroll height:', element.scrollHeight, 'Scroll top:', element.scrollTop);
      } else {
        console.warn('contentWrapper no disponible');
      }
    }, 0);
  }

  ngOnInit(): void {}

  ngOnChanges(changes: SimpleChanges) {
    if (changes['hostname'] || changes['websocketCommand']) {
      this.resetSessionState();
      setTimeout(() => {
        if (!this.destroyed && this.passwordInput && this.passwordInput.nativeElement) {
          this.passwordInput.nativeElement.focus();
        }
      }, 0);
    }
  }

  private resetSessionState() {
    this.sessionGeneration++;
    this.disconnectWebSocket();
    this.agent = null;
    this.consoleSignal = `➜#`;
    if (this.websocketCommand) {
      this.websocketCommand.command = '';
      this.websocketCommand.shell = 'cmd';
    }
    this.messages = [];
    this.commandHistory = [];
    this.commandInProgress = false;
    this.connectionError = false;
    this.authorize = false;
    this.token = null;
    this.command = '';
    this.pass = '';
  }

  private disconnectWebSocket() {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.stompSubscription) {
      try {
        this.stompSubscription.unsubscribe();
      } catch (e) {}
      this.stompSubscription = null;
    }
    if (this.stompClient) {
      const client = this.stompClient;
      this.stompClient = null;
      try {
        if (client.connected) {
          client.disconnect(() => {});
        } else if (client.ws && typeof client.ws.close === 'function') {
          client.ws.close();
        }
      } catch (e) {}
    }
  }

  ngAfterViewInit() {
    if (this.passwordInput && this.passwordInput.nativeElement) {
      this.passwordInput.nativeElement.focus();
    }
  }

  startConnection() {
    const sessionId = this.sessionGeneration;
    this.connectionError = false;
    this.accountService.identity().then(account => {
      if (this.destroyed || sessionId !== this.sessionGeneration) {
        return;
      }
      this.account = account;
      const sessionToken = this.sessionStorage.retrieve(SESSION_AUTH_TOKEN);
      const localStorageToken = this.localStorage.retrieve(SESSION_AUTH_TOKEN);
      this.token = sessionToken || localStorageToken;
      if (this.token) {
        this.getAgent(this.hostname).then(value => {
          if (this.destroyed || sessionId !== this.sessionGeneration) {
            return;
          }
          this.agent = value;
          if (this.agent && this.agent.status === AgentStatusEnum.ONLINE) {
            this.initializeWebSocketConnection(sessionId);
            this.getCommands(value, sessionId);
          } else {
            this.connectionError = true;
          }
        }, () => {
          if (!this.destroyed && sessionId === this.sessionGeneration) {
            this.connectionError = true;
          }
        });
      }
    });
  }

  getCommands(agent: AgentType, sessionId: number = this.sessionGeneration) {
    this.agentManagerService.getAgentCommands({
      pageNumber: 1,
      pageSize: ITEMS_PER_PAGE,
      searchQuery: 'agent_id.Is=' + agent.id.toString(),
      sortBy: 'id,desc'
    }).subscribe(response => {
      if (this.destroyed || sessionId !== this.sessionGeneration) {
        return;
      }
      this.commandHistory = response.body.map(value => value.command);
    });
  }

  getAgent(hostname: string): Promise<AgentType> {
    return new Promise<AgentType>((resolve, reject) => {
        this.agentManagerService.getAgent(hostname).subscribe(response => {
          resolve(response.body);
        }, () => reject());
      }
    );
  }

  focusCommandInput() {
    setTimeout(() => {
      if (this.commandInput) {
        this.commandInput.nativeElement.focus();
      }
    }, 150);
  }

  initializeWebSocketConnection(sessionId: number = this.sessionGeneration) {
    if (this.destroyed || sessionId !== this.sessionGeneration) {
      return;
    }
    this.disconnectWebSocket();
    const ws = new SockJS(this.serverUrl + 'ws?access_token=' + this.token);
    const stompClient = Stomp.over(ws);
    if (stompClient) {
      this.stompClient = stompClient;
      this.stompClient.withCredentials = false;
      this.stompClient.crossDomain = true;
      this.stompClient.connect({}, (frame) => {
        if (this.destroyed || sessionId !== this.sessionGeneration) {
          try {
            stompClient.disconnect(() => {});
          } catch (e) {}
          return;
        }
        this.connectionError = false;
        this.openSocket(sessionId);
        this.authorize = true;
        this.cdr.detectChanges();
        this.focusCommandInput();
      }, (error) => this.errorCallBack(error, sessionId));
    } else {
      this.connectionError = true;
    }
  }

  errorCallBack = (error, sessionId: number = this.sessionGeneration) => {
    if (this.destroyed || sessionId !== this.sessionGeneration) {
      return;
    }
    console.log('errorCallBack -> ' + error);
    this.connectionError = true;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.destroyed && sessionId === this.sessionGeneration) {
        this.initializeWebSocketConnection(sessionId);
      }
    }, 5000);
  }

  sendCommand() {
    this.messages.push(this.consoleSignal + ' ' + this.command);
    this.commandHistory.push(this.command);
    this.commandInProgress = true;
    this.websocketCommand.command = this.command;
    this.stompClient.send('/app/command/' + this.agent.hostname, {}, JSON.stringify(this.websocketCommand));
  }

  openSocket(sessionId: number = this.sessionGeneration) {
    const subUrl = `/user/topic/${this.agent.hostname}`;
    this.stompSubscription = this.stompClient.subscribe(subUrl, (message) => {
      if (this.destroyed || sessionId !== this.sessionGeneration) {
        return;
      }
      this.commandInProgress = false;
      this.messages.push(escapeAndBreakLine(message.body.toString()));
      this.command = '';
      setTimeout(() => {
        if (!this.destroyed && sessionId === this.sessionGeneration) {
          this.scrollToBottom();
          this.focusCommandInput();
          this.cdr.detectChanges();
        }
      }, 150);
    });
  }

  handleCommandHistory(event: KeyboardEvent) {
    const key = event.key;

    if (key === 'ArrowUp') {
      // Handle keyup event
      event.preventDefault();
      this.setCommandFromHistory(true);
    } else if (key === 'ArrowDown') {
      // Handle keydown event
      event.preventDefault();
      this.setCommandFromHistory(false);
    }
  }

  setCommandFromHistory(isPrevious: boolean) {
    if (isPrevious) {
      // Get previous command from history
      const previousCommandIndex = this.commandHistory.length - 1;
      if (previousCommandIndex >= 0) {
        // Set the previous command in your input field or wherever you want to use it
        this.command = this.commandHistory[previousCommandIndex];
        // Remove the previous command from history to avoid duplicates
        this.commandHistory.splice(previousCommandIndex, 1);
      }
    } else {
      // Get next command from history
      const nextCommandIndex = this.commandHistory.length + 1;
      if (nextCommandIndex <= this.commandHistory.length) {
        // Set the next command in your input field or wherever you want to use it
        this.command = this.commandHistory[nextCommandIndex];
        // Remove the next command from history to avoid duplicates
        this.commandHistory.splice(nextCommandIndex, 1);
      }
    }
  }


  closeConsole() {
    this.close.emit(true);
  }

  checkPassword() {
    if (this.passwordInput && this.passwordInput.nativeElement) {
      this.passwordInput.nativeElement.blur();
    }
    const sessionId = this.sessionGeneration;
    const uuid = UUID.UUID();
    this.accountService.checkPassword(this.pass, uuid).subscribe(response => {
      if (this.destroyed || sessionId !== this.sessionGeneration) {
        return;
      }
      if (response.body !== uuid) {
        this.toast.showError('Invalid check UUID', 'UUID to check your password does not match');
      } else {
        this.startConnection();
      }
    }, () => {
      if (!this.destroyed && sessionId === this.sessionGeneration) {
        this.toast.showError('Incorrect Password', 'Please enter your password again');
      }
    });
  }

  insertVariablePlaceholder($event: string) {
    this.command += `$[${$event}]`;
  }

  ngOnDestroy(): void {
    this.destroyed = true;
    this.sessionGeneration++;
    this.disconnectWebSocket();
  }
}
